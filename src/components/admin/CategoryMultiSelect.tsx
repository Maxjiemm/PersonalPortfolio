import { Check, Plus } from 'lucide-react';
import { mergeUniqueCategories } from '../../lib/categories';

interface CategoryMultiSelectProps {
  availableCategories: string[];
  selectedCategories: string[];
  pendingInput: string;
  onPendingInputChange: (value: string) => void;
  onToggleCategory: (category: string) => void;
  onAddCategories: (raw: string) => void;
  compact?: boolean;
}

export function CategoryMultiSelect({
  availableCategories,
  selectedCategories,
  pendingInput,
  onPendingInputChange,
  onToggleCategory,
  onAddCategories,
  compact = false,
}: CategoryMultiSelectProps) {
  const allOptions = mergeUniqueCategories(availableCategories, selectedCategories);
  const selectedKeys = new Set(selectedCategories.map((c) => c.toLowerCase()));

  const commitPending = () => {
    if (!pendingInput.trim()) return;
    onAddCategories(pendingInput);
    onPendingInputChange('');
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {allOptions.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Select categories">
          {allOptions.map((cat) => {
            const active = selectedKeys.has(cat.toLowerCase());
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleCategory(cat)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 font-medium transition-colors ${
                  compact ? 'h-7 text-[11px]' : 'h-8 text-xs'
                } ${
                  active
                    ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                    : 'border-[#DCD5CA] bg-[#FAF8F5] text-[#6E685F] hover:border-[#181715]/50 hover:text-[#181715] dark:border-[#2C2C32] dark:bg-[#18181B] dark:text-[#9A958C] dark:hover:border-[#F5F3EE]/50 dark:hover:text-[#F5F3EE]'
                }`}
              >
                {active && <Check className="h-3 w-3 shrink-0" />}
                <span>{cat}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
          No saved categories yet — type one below to add it to your list.
        </p>
      )}

      <div className="flex gap-2">
        <input
          type="text"
          value={pendingInput}
          onChange={(e) => onPendingInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitPending();
            }
          }}
          placeholder="Add new category (e.g. Automotive, Travel)"
          className={`flex-1 rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE] ${
            compact ? 'h-8 text-xs' : 'h-9 text-sm'
          }`}
        />
        <button
          type="button"
          onClick={commitPending}
          disabled={!pendingInput.trim()}
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-40 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22] ${
            compact ? 'h-8' : 'h-9'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add</span>
        </button>
      </div>
    </div>
  );
}
