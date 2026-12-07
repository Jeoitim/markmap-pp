import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useI18n } from '../i18n-hook'

export type RepositoryEntryKind = 'markdown' | 'mermaid' | 'folder'

interface RepositoryCreateDialogProps {
  kind: RepositoryEntryKind
  location: string
  onCreate: (name: string) => Promise<void>
  onClose: () => void
}

export default function RepositoryCreateDialog({ kind, location, onCreate, onClose }: RepositoryCreateDialogProps) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const isFile = kind !== 'folder'
  const title = kind === 'markdown' ? '新建 Markdown 文件' : kind === 'mermaid' ? '新建 Mermaid 文档' : '新建文件夹'
  const [name, setName] = useState(kind === 'markdown' ? t('未命名.md') : kind === 'mermaid' ? t('未命名.mmd') : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    nameRef.current?.focus()
    nameRef.current?.select()
    return () => dialog?.close()
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current) return
    const value = name.trim()
    if (!value || value === '.' || value === '..' || value.toLowerCase() === '.git' || /[\\/]/.test(value)) {
      setError(t(isFile ? '文件名无效，不能包含路径分隔符' : '文件夹名称无效'))
      nameRef.current?.focus()
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await onCreate(value)
      onClose()
    } catch (error) {
      setError(t(error instanceof Error ? error.message : '新建失败，请重试'))
      setBusy(false)
      submitting.current = false
      nameRef.current?.focus()
    }
  }

  return (
    <dialog ref={dialogRef} className="repository-create-dialog" aria-labelledby="repository-create-title" onCancel={(event) => {
      event.preventDefault()
      if (!submitting.current) onClose()
    }}>
      <form onSubmit={(event) => void submit(event)} aria-busy={busy}>
        <header>
          <h2 id="repository-create-title">{t(title)}</h2>
          <p title={location}>{location}</p>
        </header>
        <label>
          <span>{t(isFile ? '文件名' : '文件夹名称')}</span>
          <input ref={nameRef} value={name} readOnly={busy} spellCheck={false} autoComplete="off" aria-invalid={Boolean(error)} aria-describedby={error ? 'repository-create-error' : undefined} onChange={(event) => { setName(event.target.value); setError('') }} />
        </label>
        {error && <p className="repository-create-error" id="repository-create-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="button" disabled={busy} onClick={onClose}>{t('取消')}</button>
          <button type="submit" className="button primary" disabled={busy || !name.trim()}>
            {busy && <span className="loading-spinner" aria-hidden="true" />}
            {t(busy ? '创建中…' : '创建')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
