Option Explicit

Dim shell, fso, root, scriptPath, command, quotedScript
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = fso.BuildPath(root, "launcher/launcher.ps1")
quotedScript = Replace(scriptPath, "'", "''")
shell.CurrentDirectory = root
shell.Environment("PROCESS")("LISTING_STUDIO_ROOT") = root
command = "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command " & Chr(34) & "& ([ScriptBlock]::Create([System.IO.File]::ReadAllText('" & quotedScript & "', [System.Text.Encoding]::UTF8))).Invoke()" & Chr(34)
shell.Run command, 0, False
