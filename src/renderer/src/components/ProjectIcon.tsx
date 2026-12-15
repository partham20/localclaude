import type { Project } from '../../../shared/types'
import { PROJECT_COLORS, PROJECT_ICONS, projectColor, projectIcon, type ProjectColor } from '../../../shared/projectLook'
import { Icon } from './Icon'

/** A project's icon in its colour. `badge` draws it on a soft round tile of the same colour. */
export function ProjectIcon({ project, size = 16, badge = false, className = '' }: { project: Pick<Project, 'id' | 'icon' | 'color'>; size?: number; badge?: boolean; className?: string }) {
  const color = projectColor(project)
  if (!badge)
    return (
      <span className={'project-icon ' + className} style={{ color }}>
        <Icon name={projectIcon(project)} size={size} />
      </span>
    )
  return (
    <span className={'project-badge ' + className} style={{ color, ['--pc' as string]: color }}>
      <Icon name={projectIcon(project)} size={size} />
    </span>
  )
}

/** Choose a project's icon and colour. */
export function ProjectLookPicker({ project, onChange }: { project: Pick<Project, 'id' | 'icon' | 'color'>; onChange: (patch: { icon?: string; color?: string }) => void }) {
  const current = projectIcon(project)
  const color = projectColor(project)
  return (
    <div className="look-picker">
      <div className="look-colors" role="radiogroup" aria-label="Colour">
        {(Object.keys(PROJECT_COLORS) as ProjectColor[]).map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={PROJECT_COLORS[c] === color}
            aria-label={c}
            title={c[0].toUpperCase() + c.slice(1)}
            className={'look-color' + (PROJECT_COLORS[c] === color ? ' on' : '')}
            style={{ background: PROJECT_COLORS[c] }}
            onClick={() => onChange({ color: c })}
          />
        ))}
      </div>
      <div className="look-icons" role="radiogroup" aria-label="Icon">
        {PROJECT_ICONS.map((i) => (
          <button
            key={i}
            role="radio"
            aria-checked={i === current}
            aria-label={i}
            className={'look-icon' + (i === current ? ' on' : '')}
            style={i === current ? { color, borderColor: color } : undefined}
            onClick={() => onChange({ icon: i })}
          >
            <Icon name={i} size={18} />
          </button>
        ))}
      </div>
    </div>
  )
}
