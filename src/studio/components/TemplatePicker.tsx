import { GRID_TEMPLATES, type TemplateSpan } from '../templates/gridTemplates';

interface TemplatePickerProps {
  activeTemplateId: string | undefined;
  scope: TemplateSpan;
  canApply: boolean;
  onScopeChange: (scope: TemplateSpan) => void;
  onSelect: (templateId: string) => void;
}

const TEMPLATE_SCOPES: Array<{ span: TemplateSpan; label: string }> = [
  { span: 1, label: 'Single slide' },
  { span: 2, label: 'Double slide' },
  { span: 3, label: 'Triple slide' },
];

export function TemplatePicker({
  activeTemplateId,
  scope,
  canApply,
  onScopeChange,
  onSelect,
}: TemplatePickerProps) {
  const templates = GRID_TEMPLATES.filter((template) => template.span === scope);

  return (
    <>
      <div className="template-tabs" role="tablist" aria-label="Template span">
        {TEMPLATE_SCOPES.map((item) => {
          const count = GRID_TEMPLATES.filter((template) => template.span === item.span).length;
          return (
            <button
              type="button"
              key={item.span}
              role="tab"
              aria-selected={scope === item.span}
              className={scope === item.span ? 'is-active' : ''}
              onClick={() => onScopeChange(item.span)}
            >
              {item.label}<span>{String(count).padStart(2, '0')}</span>
            </button>
          );
        })}
      </div>
      <div className="template-picker" role="group" aria-label="Grid layout templates">
      {templates.map((template) => (
        <button
          type="button"
          key={template.id}
          className={`template-card${activeTemplateId === template.id ? ' is-active' : ''}`}
          onClick={() => onSelect(template.id)}
          disabled={!canApply}
          aria-pressed={activeTemplateId === template.id}
          title={template.name}
        >
          <span
            className={`template-preview span-${template.span}`}
            aria-hidden="true"
            style={{ backgroundColor: template.backgroundColor ?? 'var(--preview-bg)' }}
          >
            {template.cells.map((cell) => (
              <span
                key={cell.id}
                className="template-preview-cell"
                style={{
                  left: `${cell.x * 100}%`,
                  top: `${cell.y * 100}%`,
                  width: `${cell.w * 100}%`,
                  height: `${cell.h * 100}%`,
                }}
              />
            ))}
          </span>
          <span className="template-name">{template.name}</span>
        </button>
      ))}
      </div>
    </>
  );
}
