import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './lib/api'
import type { Health, Project } from './types'
import { UploadStudio } from './components/UploadStudio'
import { Studio } from './components/Studio'
import { Icon } from './components/Icon'
import { FreeformStudio } from './components/FreeformStudio'

export default function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [health, setHealth] = useState<Health | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [view, setView] = useState<'listing' | 'freeform'>('listing')
  // Read the pointer once at mount: the persistence effect below must not erase it before the project list resolves.
  const initialProjectId = useRef<string | null>(localStorage.getItem('listing-studio-project'))

  const notify = useCallback((message: string) => setToast(message), [])
  useEffect(() => { if (toast) { const timer = window.setTimeout(() => setToast(''), 3200); return () => clearTimeout(timer) } }, [toast])
  useEffect(() => {
    Promise.all([api.projects(), api.health()]).then(([list, status]) => {
      setProjects(list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
      setHealth(status)
      const saved = initialProjectId.current
      setProject(list.find(item => item.id === saved) ?? null)
    }).catch(reason => setError(reason.message)).finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    if (loading) return
    if (project) localStorage.setItem('listing-studio-project', project.id)
    else localStorage.removeItem('listing-studio-project')
  }, [project?.id, loading])

  const updateProject = useCallback((next: Project) => {
    setProject(next)
    setProjects(current => [next, ...current.filter(item => item.id !== next.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
  }, [])
  const openProject = (next: Project) => setProject(next)
  const deleteProject = async (id: string) => {
    await api.remove(id)
    setProjects(current => current.filter(item => item.id !== id))
    if (project?.id === id) setProject(null)
    notify('项目已删除')
  }

  return <>
    {project ? <Studio project={project} health={health} onChange={updateProject} onBack={() => setProject(null)} notify={notify} /> :
      view === 'freeform' ? <FreeformStudio health={health} onBack={() => setView('listing')} notify={notify} /> :
      <UploadStudio projects={projects} health={health} onOpen={openProject} onCreated={updateProject} onDelete={deleteProject} onHealthChange={setHealth} onOpenFreeform={() => setView('freeform')} notify={notify} />}
    {loading && <div className="loading-screen"><div className="brand-mark"><Icon name="wand" /></div><span>正在准备工作台…</span></div>}
    {error && <div className="toast error"><span>{error}</span><button onClick={() => setError('')}><Icon name="close" size={16}/></button></div>}
    {toast && <div className="toast"><Icon name="check" size={18}/><span>{toast}</span></div>}
  </>
}
