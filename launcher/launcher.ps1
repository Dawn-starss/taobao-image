[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$root = if (-not [string]::IsNullOrWhiteSpace($env:LISTING_STUDIO_ROOT)) {
  [System.IO.Path]::GetFullPath($env:LISTING_STUDIO_ROOT)
} else {
  [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
}
$serverEntry = Join-Path $root 'server/index.ts'
$stateDir = Join-Path $root '.launcher'
$logDir = Join-Path $stateDir 'logs'
$stateFile = Join-Path $stateDir 'app-process.json'
$tokenFile = Join-Path $stateDir 'shutdown-token.txt'
$settingsFile = Join-Path $stateDir 'settings.json'
$launcherLog = Join-Path $logDir 'launcher.log'
$port = 8787
$baseUrl = 'http://127.0.0.1:' + $port
$healthUrl = $baseUrl + '/api/health'
$shutdownUrl = $baseUrl + '/api/shutdown'

New-Item -ItemType Directory -Path $logDir -Force | Out-Null

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\TaobaoListingStudioLauncher', [ref]$createdNew)
if (-not $createdNew) {
  [void][System.Windows.MessageBox]::Show('启动器已经打开，请查看任务栏中的“上架工厂启动器”。', '上架工厂', 'OK', 'Information')
  exit 0
}

$script:state = 'stopped'
$script:managedPid = 0
$script:managedStartTime = ''
$script:appProcess = $null
$script:shutdownToken = ''
$script:currentLog = $launcherLog
$script:deadline = [DateTime]::UtcNow
$script:restartAfterStop = $false
$script:closeAfterStop = $false
$script:allowClose = $false
$script:healthMisses = 0
$script:tickCount = 0
$script:autoOpen = $true

function Write-LauncherLog([string]$message) {
  $line = '[' + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '] ' + $message
  Add-Content -Path $launcherLog -Value $line -Encoding UTF8
}

function Test-AppHealth {
  try {
    $response = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 1
    return $response.ok -eq $true
  } catch {
    return $false
  }
}

function Test-ManagedProcess {
  if ($script:managedPid -le 0 -or -not $script:managedStartTime) { return $false }
  try {
    $process = Get-Process -Id $script:managedPid -ErrorAction Stop
    $actualStartTime = $process.StartTime.ToUniversalTime().ToString('o')
    return $actualStartTime -eq $script:managedStartTime
  } catch {
    return $false
  }
}

function Resolve-Node {
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($null -ne $command -and (Test-Path $command.Source)) { return $command.Source }
  $bundled = Join-Path $env:USERPROFILE '.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe'
  if (Test-Path $bundled) { return $bundled }
  return ''
}

function Save-Settings {
  $settings = @{ autoOpen = [bool]$script:autoOpen }
  Set-Content -Path $settingsFile -Value ($settings | ConvertTo-Json) -Encoding UTF8
}

function Read-Settings {
  try {
    if (Test-Path $settingsFile) {
      $settings = Get-Content -Path $settingsFile -Raw -Encoding UTF8 | ConvertFrom-Json
      $script:autoOpen = [bool]$settings.autoOpen
    }
  } catch {
    Write-LauncherLog '设置文件读取失败，已使用默认设置。'
  }
}

function Save-ProcessState {
  $state = @{
    pid = $script:managedPid
    port = $port
    startedAt = $script:managedStartTime
    logFile = $script:currentLog
  }
  Set-Content -Path $stateFile -Value ($state | ConvertTo-Json) -Encoding UTF8
  Set-Content -Path $tokenFile -Value $script:shutdownToken -Encoding UTF8 -NoNewline
}

function Clear-ProcessState {
  Remove-Item -Path $stateFile -Force -ErrorAction SilentlyContinue
  Remove-Item -Path $tokenFile -Force -ErrorAction SilentlyContinue
}

function Refresh-AppLog {
  try {
    if ((Test-Path $script:currentLog) -and ($null -ne $script:logBox)) {
      $lines = Get-Content -Path $script:currentLog -Tail 70 -Encoding UTF8
      $script:logBox.Text = [string]::Join([Environment]::NewLine, $lines)
      $script:logBox.ScrollToEnd()
    }
  } catch {
    $script:logBox.Text = '暂时无法读取日志：' + $_.Exception.Message
  }
}

function Open-App {
  try {
    Start-Process $baseUrl
    Write-LauncherLog '已请求浏览器打开应用。'
  } catch {
    [void][System.Windows.MessageBox]::Show('无法自动打开浏览器，请手动访问：' + $baseUrl, '打开应用', 'OK', 'Warning')
  }
}

function Set-UiState {
  $script:statusDot.Fill = [System.Windows.Media.Brushes]::Gray
  $script:progressBar.Visibility = 'Collapsed'
  $script:startButton.IsEnabled = $false
  $script:openButton.IsEnabled = $false
  $script:restartButton.IsEnabled = $false
  $script:stopButton.IsEnabled = $false
  $script:forceButton.Visibility = 'Collapsed'

  switch ($script:state) {
    'stopped' {
      $script:statusText.Text = '未运行'
      $script:detailText.Text = '点击“启动应用”，后台服务将隐藏运行。'
      $script:startButton.IsEnabled = $true
    }
    'starting' {
      $script:statusText.Text = '正在启动'
      $script:detailText.Text = '正在初始化服务，请稍候……'
      $script:statusDot.Fill = [System.Windows.Media.Brushes]::Orange
      $script:progressBar.Visibility = 'Visible'
    }
    'running' {
      $script:statusText.Text = '正在运行'
      $script:detailText.Text = '关闭本启动器不会停止应用。'
      $script:statusDot.Fill = [System.Windows.Media.Brushes]::MediumSeaGreen
      $script:openButton.IsEnabled = $true
      $script:restartButton.IsEnabled = $true
      $script:stopButton.IsEnabled = $true
    }
    'stopping' {
      $script:statusText.Text = '正在停止'
      $script:detailText.Text = '正在等待活动请求结束……'
      $script:statusDot.Fill = [System.Windows.Media.Brushes]::Orange
      $script:progressBar.Visibility = 'Visible'
    }
    'external' {
      $script:statusText.Text = '检测到现有服务'
      $script:detailText.Text = '该服务不是由启动器管理，请先使用原方式关闭。'
      $script:statusDot.Fill = [System.Windows.Media.Brushes]::Orange
      $script:openButton.IsEnabled = $true
    }
    'error' {
      $script:statusText.Text = '需要处理'
      $script:detailText.Text = '请查看日志；若旧进程仍在，可先强制停止。'
      $script:statusDot.Fill = [System.Windows.Media.Brushes]::IndianRed
      $script:startButton.IsEnabled = -not (Test-ManagedProcess)
      $script:forceButton.Visibility = if ($script:managedPid -gt 0) { 'Visible' } else { 'Collapsed' }
    }
  }

  $script:pidText.Text = if ($script:managedPid -gt 0) { '进程 ID：' + $script:managedPid } else { '进程 ID：—' }
  $script:addressText.Text = $baseUrl
}

function Complete-Stop {
  Write-LauncherLog '应用已停止。'
  $script:appProcess = $null
  $script:managedPid = 0
  $script:managedStartTime = ''
  $script:shutdownToken = ''
  $script:currentLog = $launcherLog
  $script:healthMisses = 0
  $script:state = 'stopped'
  Clear-ProcessState
  Set-UiState
  Refresh-AppLog

  if ($script:restartAfterStop) {
    $script:restartAfterStop = $false
    Start-App
  } elseif ($script:closeAfterStop) {
    $script:closeAfterStop = $false
    $script:allowClose = $true
    $script:window.Close()
  }
}

function Restore-AppState {
  if ((Test-Path $stateFile) -and (Test-Path $tokenFile)) {
    try {
      $saved = Get-Content -Path $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
      $script:managedPid = [int]$saved.pid
      $script:managedStartTime = [string]$saved.startedAt
      $script:currentLog = [string]$saved.logFile
      $script:shutdownToken = Get-Content -Path $tokenFile -Raw -Encoding UTF8
      if ((Test-AppHealth) -and (Test-ManagedProcess)) {
        try { $script:appProcess = Get-Process -Id $script:managedPid -ErrorAction Stop } catch { $script:appProcess = $null }
        $script:state = 'running'
        Write-LauncherLog ('已重新接管应用进程 ' + $script:managedPid + '。')
        return
      }
      if (Test-ManagedProcess) {
        $script:state = 'starting'
        $script:deadline = [DateTime]::UtcNow.AddSeconds(30)
        Write-LauncherLog ('应用仍在启动，已重新接管进程 ' + $script:managedPid + '。')
        return
      }
    } catch {
      Write-LauncherLog '进程状态文件无效，已清理。'
    }
    $script:appProcess = $null
    $script:managedPid = 0
    $script:shutdownToken = ''
    $script:currentLog = $launcherLog
    Clear-ProcessState
  }

  if (Test-AppHealth) {
    $script:state = 'external'
  } else {
    $script:state = 'stopped'
  }
}

function Start-App {
  if (Test-AppHealth) {
    Restore-AppState
    Set-UiState
    return
  }
  if (Test-ManagedProcess) {
    [void][System.Windows.MessageBox]::Show('旧的应用进程仍未退出。请先停止或强制停止，再重新启动。', '启动应用', 'OK', 'Warning')
    return
  }
  if (-not (Test-Path $serverEntry)) {
    [void][System.Windows.MessageBox]::Show('缺少 server/index.ts，应用文件不完整。', '启动失败', 'OK', 'Error')
    return
  }
  if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    [void][System.Windows.MessageBox]::Show('首次运行需要先安装依赖。请先双击 start.bat 完成安装，之后再使用图形启动器。', '需要安装依赖', 'OK', 'Information')
    return
  }
  $nodeExe = Resolve-Node
  if (-not $nodeExe) {
    [void][System.Windows.MessageBox]::Show('找不到 Node.js。请安装 Node.js，或恢复 DSH 内置 Node 环境。', '启动失败', 'OK', 'Error')
    return
  }

  try {
    $script:shutdownToken = ([Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N'))
    $script:currentLog = Join-Path $logDir ('app-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.log')
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $nodeExe
    $startInfo.Arguments = '"' + $serverEntry + '"'
    $startInfo.WorkingDirectory = $root
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $startInfo.RedirectStandardOutput = $false
    $startInfo.RedirectStandardError = $false
    $startInfo.EnvironmentVariables['PORT'] = [string]$port
    $startInfo.EnvironmentVariables['LISTING_STUDIO_SHUTDOWN_TOKEN'] = $script:shutdownToken
    $startInfo.EnvironmentVariables['LISTING_STUDIO_LOG_FILE'] = $script:currentLog
    $script:appProcess = [System.Diagnostics.Process]::Start($startInfo)
    $script:managedPid = $script:appProcess.Id
    $script:managedStartTime = $script:appProcess.StartTime.ToUniversalTime().ToString('o')
    $script:healthMisses = 0
    Save-ProcessState
    $script:deadline = [DateTime]::UtcNow.AddSeconds(30)
    $script:state = 'starting'
    Write-LauncherLog ('已隐藏启动应用进程 ' + $script:managedPid + '。')
    Set-UiState
    Refresh-AppLog
  } catch {
    $script:state = 'error'
    Write-LauncherLog ('启动失败：' + $_.Exception.Message)
    Set-UiState
    [void][System.Windows.MessageBox]::Show('启动失败：' + $_.Exception.Message, '上架工厂', 'OK', 'Error')
  }
}

function Request-Stop {
  if ($script:state -eq 'stopped') {
    Complete-Stop
    return
  }
  if ($script:state -eq 'external') {
    $script:restartAfterStop = $false
    [void][System.Windows.MessageBox]::Show('当前服务不是由启动器启动，为避免误关其他程序，启动器不会操作它。', '停止应用', 'OK', 'Warning')
    return
  }
  if ($script:managedPid -le 0 -or -not $script:shutdownToken) {
    Complete-Stop
    return
  }

  $script:state = 'stopping'
  $script:deadline = [DateTime]::UtcNow.AddSeconds(12)
  Set-UiState
  Write-LauncherLog '已发送正常停止请求。'
  try {
    $headers = @{ 'X-Listing-Studio-Shutdown' = $script:shutdownToken }
    $null = Invoke-RestMethod -Uri $shutdownUrl -Method Post -Headers $headers -TimeoutSec 2
  } catch {
    Write-LauncherLog ('正常停止请求未收到响应：' + $_.Exception.Message)
    if (Test-AppHealth) {
      $script:state = 'error'
      Set-UiState
      [void][System.Windows.MessageBox]::Show('应用未响应正常停止请求。可以稍后重试，或确认后使用“强制停止”。', '停止应用', 'OK', 'Warning')
    }
  }
}

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="上架工厂启动器" Width="650" Height="690" MinWidth="600" MinHeight="650"
        WindowStartupLocation="CenterScreen" Background="#F5F3EF"
        FontFamily="Microsoft YaHei UI" Foreground="#24211E">
  <Window.Resources>
    <Style x:Key="BaseButton" TargetType="Button">
      <Setter Property="Height" Value="43"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Border" Background="{TemplateBinding Background}" CornerRadius="8" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Border" Property="Opacity" Value="0.86"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter TargetName="Border" Property="Opacity" Value="0.38"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="PrimaryButton" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="#E85D35"/><Setter Property="Foreground" Value="White"/>
    </Style>
    <Style x:Key="SecondaryButton" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="#292622"/><Setter Property="Foreground" Value="White"/>
    </Style>
    <Style x:Key="LightButton" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="#E8E3DC"/><Setter Property="Foreground" Value="#3C3732"/>
    </Style>
    <Style x:Key="DangerButton" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="#F6DFDA"/><Setter Property="Foreground" Value="#A73D2B"/>
    </Style>
  </Window.Resources>
  <Grid Margin="28">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/><RowDefinition Height="*"/><RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>

    <Grid Grid.Row="0" Margin="0,0,0,24">
      <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
      <Border Width="52" Height="52" CornerRadius="14" Background="#E85D35">
        <TextBlock Text="淘" Foreground="White" FontSize="27" FontWeight="Bold" HorizontalAlignment="Center" VerticalAlignment="Center"/>
      </Border>
      <StackPanel Grid.Column="1" Margin="14,1,0,0">
        <TextBlock Text="上架工厂" FontSize="25" FontWeight="Bold"/>
        <TextBlock Text="本地应用启动器 · 无命令行窗口" FontSize="12" Foreground="#777069" Margin="0,4,0,0"/>
      </StackPanel>
    </Grid>

    <Border Grid.Row="1" Background="White" CornerRadius="12" Padding="20" Margin="0,0,0,18">
      <StackPanel>
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
          <Ellipse x:Name="StatusDot" Width="11" Height="11" Fill="Gray" VerticalAlignment="Center" Margin="0,0,10,0"/>
          <TextBlock x:Name="StatusText" Grid.Column="1" Text="未运行" FontSize="19" FontWeight="SemiBold"/>
        </Grid>
        <TextBlock x:Name="DetailText" Text="正在读取应用状态……" Foreground="#756E66" FontSize="12" Margin="21,8,0,0" TextWrapping="Wrap"/>
        <ProgressBar x:Name="ProgressBar" Height="3" Margin="21,14,0,2" IsIndeterminate="True" Visibility="Collapsed" Foreground="#E85D35" Background="#EEE8E1"/>
        <Grid Margin="21,15,0,0">
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
          <TextBlock x:Name="PidText" Text="进程 ID：—" FontSize="11" Foreground="#938A81"/>
          <TextBlock x:Name="AddressText" Grid.Column="1" Text="http://127.0.0.1:8787" FontSize="11" Foreground="#938A81"/>
        </Grid>
      </StackPanel>
    </Border>

    <Grid Grid.Row="2" Margin="0,0,0,12">
      <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
      <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/></Grid.RowDefinitions>
      <Button x:Name="StartButton" Grid.Row="0" Grid.Column="0" Content="启动应用" Style="{StaticResource PrimaryButton}" Margin="0,0,6,0"/>
      <Button x:Name="OpenButton" Grid.Row="0" Grid.Column="1" Content="打开应用" Style="{StaticResource SecondaryButton}" Margin="6,0,0,0"/>
      <Button x:Name="RestartButton" Grid.Row="1" Grid.Column="0" Content="重新启动" Style="{StaticResource LightButton}" Margin="0,10,6,0"/>
      <Button x:Name="StopButton" Grid.Row="1" Grid.Column="1" Content="停止应用" Style="{StaticResource DangerButton}" Margin="6,10,0,0"/>
    </Grid>

    <Grid Grid.Row="3" Margin="0,0,0,14">
      <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
      <CheckBox x:Name="AutoOpenCheck" Content="启动成功后自动打开应用" FontSize="12" VerticalAlignment="Center"/>
      <Button x:Name="ForceButton" Grid.Column="1" Content="强制停止" Style="{StaticResource DangerButton}" Height="31" FontSize="11" Padding="12,0" Visibility="Collapsed"/>
    </Grid>

    <Border Grid.Row="4" Background="#252320" CornerRadius="10" Padding="13">
      <Grid>
        <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="*"/></Grid.RowDefinitions>
        <Grid Grid.Row="0" Margin="0,0,0,9">
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
          <TextBlock Text="运行日志" Foreground="#D8D1C8" FontSize="12" FontWeight="SemiBold"/>
          <Button x:Name="RefreshLogButton" Grid.Column="1" Content="刷新" Background="#3B3732" Foreground="#D8D1C8" BorderThickness="0" Padding="10,3" Margin="0,0,6,0"/>
          <Button x:Name="OpenLogButton" Grid.Column="2" Content="日志目录" Background="#3B3732" Foreground="#D8D1C8" BorderThickness="0" Padding="10,3"/>
        </Grid>
        <TextBox x:Name="LogBox" Grid.Row="1" Background="#252320" Foreground="#BEB7AE" BorderThickness="0"
                 FontFamily="Consolas, Microsoft YaHei UI" FontSize="10" IsReadOnly="True" TextWrapping="Wrap"
                 VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled"/>
      </Grid>
    </Border>

    <Grid Grid.Row="5" Margin="0,16,0,0">
      <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
      <TextBlock Text="关闭启动器 ≠ 停止应用" Foreground="#8B837A" FontSize="11" VerticalAlignment="Center"/>
      <Button x:Name="ExitButton" Grid.Column="1" Content="退出启动器" Style="{StaticResource LightButton}" Height="34" FontSize="12" Padding="15,0"/>
    </Grid>
  </Grid>
</Window>
"@

[xml]$xamlDocument = $xaml
$nodeReader = New-Object System.Xml.XmlNodeReader $xamlDocument
$script:window = [System.Windows.Markup.XamlReader]::Load($nodeReader)

$script:statusDot = $script:window.FindName('StatusDot')
$script:statusText = $script:window.FindName('StatusText')
$script:detailText = $script:window.FindName('DetailText')
$script:pidText = $script:window.FindName('PidText')
$script:addressText = $script:window.FindName('AddressText')
$script:progressBar = $script:window.FindName('ProgressBar')
$script:startButton = $script:window.FindName('StartButton')
$script:openButton = $script:window.FindName('OpenButton')
$script:restartButton = $script:window.FindName('RestartButton')
$script:stopButton = $script:window.FindName('StopButton')
$script:forceButton = $script:window.FindName('ForceButton')
$script:autoOpenCheck = $script:window.FindName('AutoOpenCheck')
$script:logBox = $script:window.FindName('LogBox')
$script:refreshLogButton = $script:window.FindName('RefreshLogButton')
$script:openLogButton = $script:window.FindName('OpenLogButton')
$script:exitButton = $script:window.FindName('ExitButton')

Read-Settings
$script:autoOpenCheck.IsChecked = $script:autoOpen

$script:startButton.Add_Click({ Start-App })
$script:openButton.Add_Click({ Open-App })
$script:stopButton.Add_Click({
  $answer = [System.Windows.MessageBox]::Show('确定停止应用吗？进行中的生成任务可能中断，已保存的项目不会删除。', '停止应用', 'YesNo', 'Question')
  if ($answer -eq 'Yes') { Request-Stop }
})
$script:restartButton.Add_Click({
  $script:restartAfterStop = $true
  Request-Stop
})
$script:forceButton.Add_Click({
  $answer = [System.Windows.MessageBox]::Show('强制停止会立即结束启动器记录的应用进程，进行中的任务会中断。确定继续吗？', '强制停止', 'YesNo', 'Warning')
  if ($answer -ne 'Yes') { return }
  try {
    if (Test-ManagedProcess) {
      Stop-Process -Id $script:managedPid -Force -ErrorAction Stop
      Write-LauncherLog ('已强制停止进程 ' + $script:managedPid + '。')
    }
    Complete-Stop
  } catch {
    [void][System.Windows.MessageBox]::Show('强制停止失败：' + $_.Exception.Message, '强制停止', 'OK', 'Error')
  }
})
$script:refreshLogButton.Add_Click({ Refresh-AppLog })
$script:openLogButton.Add_Click({ Start-Process explorer.exe -ArgumentList ('"' + $logDir + '"') })
$script:autoOpenCheck.Add_Click({
  $script:autoOpen = [bool]$script:autoOpenCheck.IsChecked
  Save-Settings
})
$script:exitButton.Add_Click({ $script:window.Close() })

$script:window.Add_Closing({
  param($sender, $eventArgs)
  if ($script:allowClose) {
    Save-Settings
    return
  }
  if ($script:state -eq 'stopping') {
    $script:closeAfterStop = $true
    $eventArgs.Cancel = $true
    return
  }
  if ($script:state -eq 'running' -or $script:state -eq 'starting') {
    $eventArgs.Cancel = $true
    $message = '应用仍在运行。' + [Environment]::NewLine + [Environment]::NewLine + '是：停止应用并退出' + [Environment]::NewLine + '否：仅关闭启动器，应用继续运行' + [Environment]::NewLine + '取消：返回启动器'
    $answer = [System.Windows.MessageBox]::Show($message, '退出启动器', 'YesNoCancel', 'Question')
    if ($answer -eq 'Yes') {
      $script:closeAfterStop = $true
      Request-Stop
    } elseif ($answer -eq 'No') {
      $script:allowClose = $true
      Save-Settings
      $script:window.Close()
    }
    return
  }
  Save-Settings
})

$script:timer = New-Object System.Windows.Threading.DispatcherTimer
$script:timer.Interval = New-Object System.TimeSpan(0, 0, 1)
$script:timer.Add_Tick({
  $script:tickCount += 1

  if ($script:state -eq 'starting') {
    if (Test-AppHealth) {
      $script:state = 'running'
      $script:healthMisses = 0
      Write-LauncherLog '应用已就绪。'
      Set-UiState
      Refresh-AppLog
      if ($script:autoOpen) { Open-App }
    } elseif ([DateTime]::UtcNow -ge $script:deadline -or -not (Test-ManagedProcess)) {
      $script:state = 'error'
      Write-LauncherLog '应用启动超时或进程已退出。'
      Set-UiState
      Refresh-AppLog
      [void][System.Windows.MessageBox]::Show('应用未能正常启动，请查看运行日志。', '启动失败', 'OK', 'Error')
    }
  } elseif ($script:state -eq 'running') {
    if (($script:tickCount % 3) -eq 0) {
      if (Test-AppHealth) {
        $script:healthMisses = 0
      } else {
        $script:healthMisses += 1
        if ($script:healthMisses -ge 3 -or -not (Test-ManagedProcess)) {
          $script:state = 'error'
          Write-LauncherLog '应用健康检查失败或进程已退出。'
          Set-UiState
          Refresh-AppLog
        }
      }
    }
  } elseif ($script:state -eq 'stopping') {
    if (-not (Test-ManagedProcess)) {
      Complete-Stop
    } elseif ([DateTime]::UtcNow -ge $script:deadline) {
      $script:state = 'error'
      Write-LauncherLog '正常停止超时。'
      Set-UiState
      [void][System.Windows.MessageBox]::Show('正常停止超时。若应用仍无响应，可使用“强制停止”。', '停止超时', 'OK', 'Warning')
    }
  } elseif ($script:state -eq 'external') {
    if (-not (Test-AppHealth)) {
      $script:state = 'stopped'
      Set-UiState
    }
  }

  if (($script:tickCount % 6) -eq 0) { Refresh-AppLog }
})

$script:window.Add_Loaded({
  Restore-AppState
  Set-UiState
  Refresh-AppLog
  $script:timer.Start()
  Write-LauncherLog '启动器窗口已打开。'
})

[void]$script:window.ShowDialog()
$script:timer.Stop()
Save-Settings
$mutex.ReleaseMutex()
$mutex.Dispose()
