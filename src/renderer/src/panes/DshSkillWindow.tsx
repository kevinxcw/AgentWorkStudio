import { useEffect, useState } from 'react'
import { AlertTriangle, BookOpenText, LoaderCircle, Sparkles } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'

/**
 * Skill windows are viewers for the DSH skill catalog, not a second agent
 * runtime. A skill becomes active in a Session (its `/name` invocation); this
 * window shows the exact instructions exposed by the connected Host.
 */
export function DshSkillWindow({ name }: { name: string }) {
  const { catalog } = useWorkbench()
  const skill = catalog?.skills.find((candidate) => candidate.name === name)
  const [content, setContent] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setContent(null)
    setError(null)
    if (!skill?.path) return
    let cancelled = false
    setLoading(true)
    void window.workbench.dsh
      .readSkill(skill.path)
      .then((text) => {
        if (!cancelled) setContent(text)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [skill?.path])

  if (!skill) {
    return (
      <section className="dsh-info-window" data-testid="dsh-skill-window" data-skill-name={name}>
        <div className="info-window-empty">
          <AlertTriangle size={20} />
          <p>当前连接的 DSH Host 没有提供技能 /{name}。</p>
        </div>
      </section>
    )
  }

  return (
    <section className="dsh-info-window dsh-skill-window" data-testid="dsh-skill-window" data-skill-name={skill.name}>
      <header className="info-window-hero">
        <div className="info-window-icon">
          <Sparkles size={23} strokeWidth={1.5} />
        </div>
        <div className="info-window-copy">
          <span className="info-window-eyebrow">DSH 可用技能</span>
          <h1>/{skill.name}</h1>
          <p>{skill.description}</p>
        </div>
      </header>

      <div className="info-window-badges">
        <span className="status-pill is-good">由 DSH Host 提供</span>
        <span className="status-pill">{skill.modelInvocable ? 'Agent 可自动调用' : '仅用户可调用'}</span>
      </div>

      {skill.whenToUse && (
        <div className="skill-usage">
          <h2>何时使用</h2>
          <p>{skill.whenToUse}</p>
        </div>
      )}

      <div className="skill-source">
        <div className="skill-source-head">
          <BookOpenText size={15} aria-hidden="true" />
          <h2>技能说明</h2>
          {skill.path && <code title={skill.path}>{skill.path}</code>}
        </div>
        {!skill.path && (
          <p className="sidebar-note">这个技能的提供者没有公开文件路径；DSH 会在会话中按需加载它。</p>
        )}
        {loading && (
          <p className="sidebar-note">
            <LoaderCircle size={13} className="spin" /> 正在读取 SKILL.md…
          </p>
        )}
        {error && (
          <div className="info-window-error" role="alert">
            <AlertTriangle size={15} /> {error}
          </div>
        )}
        {content !== null && (
          <pre className="skill-markdown" data-testid="skill-content">
            {content}
          </pre>
        )}
      </div>

      <footer className="skill-window-foot">
        <Sparkles size={13} aria-hidden="true" />
        在 DSH 会话输入框中键入 <code>/{skill.name}</code> 来使用它。技能本身不是独立的后台任务。
      </footer>
    </section>
  )
}
