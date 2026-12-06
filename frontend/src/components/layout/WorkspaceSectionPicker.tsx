import { useId } from 'react'
import { useNavigate } from 'react-router'

export type WorkspaceSection = { path: string; label: string }

interface WorkspaceSectionPickerProps {
  label: string
  activePath: string
  sections: readonly WorkspaceSection[]
  currentPage?: WorkspaceSection
}

export function WorkspaceSectionPicker({ label, activePath, sections, currentPage }: WorkspaceSectionPickerProps) {
  const id = useId()
  const navigate = useNavigate()

  return (
    <div className="workspace-mobile-nav">
      <label className="sr-only" htmlFor={id}>{label}</label>
      <span id={`${id}-description`} className="sr-only">Choosing a section opens that page.</span>
      <select
        id={id}
        className="form-control"
        value={currentPage ? currentPage.path : activePath}
        aria-describedby={`${id}-description`}
        onChange={event => { void navigate(event.target.value) }}
      >
        {currentPage && <option value={currentPage.path} disabled>{currentPage.label}</option>}
        {sections.map(section => <option key={section.path} value={section.path}>{section.label}</option>)}
      </select>
    </div>
  )
}
