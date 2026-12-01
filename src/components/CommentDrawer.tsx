import React, { useEffect, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { PhotoComment } from '../types';
import { getSavedClientName, saveClientName } from '../lib/api';

interface CommentPanelContentProps {
  photoFilename: string;
  comments: PhotoComment[];
  onSubmitComment: (authorName: string, body: string) => Promise<void>;
  onClose?: () => void;
  compact?: boolean;
}

function formatCommentTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function CommentPanelContent({
  photoFilename,
  comments,
  onSubmitComment,
  onClose,
  compact = false,
}: CommentPanelContentProps) {
  const [savedName, setSavedName] = useState<string>(() => getSavedClientName());
  const [editingName, setEditingName] = useState<boolean>(() => !getSavedClientName());
  const [nameInput, setNameInput] = useState<string>(() => getSavedClientName());
  const [bodyInput, setBodyInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const current = getSavedClientName();
    setSavedName(current);
    setNameInput(current);
    if (current) setEditingName(false);
  }, []);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameInput.trim();
    if (!cleaned) {
      setError('Please enter your name before commenting.');
      return;
    }
    saveClientName(cleaned);
    setSavedName(cleaned);
    setEditingName(false);
    setError('');
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const author = savedName.trim();
    const text = bodyInput.trim();
    if (!author) {
      setEditingName(true);
      return;
    }
    if (!text) return;

    setSubmitting(true);
    setError('');
    try {
      await onSubmitComment(author, text);
      setBodyInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post comment');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-4 border-b border-[#E6E0D6] px-5 py-4 dark:border-[#26262A]">
        <div className="min-w-0">
          <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">Notes &amp; Feedback</h3>
          <p className="mt-0.5 truncate font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">{photoFilename}</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#6E685F] transition-colors hover:bg-[#EFEAE2] hover:text-[#181715] dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Existing Comments List */}
      <div className={`flex-1 overflow-y-auto px-5 py-4 ${compact ? 'max-h-[42vh]' : ''}`}>
        {comments.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <MessageSquare className="h-6 w-6 text-[#6E685F]/50 dark:text-[#9A958C]/50" />
            <p className="mt-2.5 text-sm text-[#6E685F] dark:text-[#9A958C]">No notes on this frame yet.</p>
            <p className="mt-1 text-xs text-[#6E685F]/80 dark:text-[#9A958C]/80">
              Leave retouching requests, crop notes, or print preferences below.
            </p>
          </div>
        ) : (
          <ul className="space-y-4">
            {comments.map((comment) => (
              <li
                key={comment.id}
                className="border-b border-[#E6E0D6]/70 pb-3.5 last:border-none dark:border-[#26262A]/70"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#181715] dark:text-[#F5F3EE]">{comment.authorName}</span>
                  <span className="tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                    {formatCommentTime(comment.createdAt)}
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-[#2C2A27] dark:text-[#DEDBD4]">{comment.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Named Author Gate / Composer */}
      <div className="border-t border-[#E6E0D6] bg-[#F3EFE9]/50 px-5 py-4 dark:border-[#26262A] dark:bg-[#111113]">
        {editingName || !savedName ? (
          <form onSubmit={handleSaveName} className="space-y-3">
            <div>
              <label
                htmlFor="mwac-client-name"
                className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
              >
                Enter your name to leave notes
              </label>
              <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                Saved in your browser so you only enter it once.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                id="mwac-client-name"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Clara"
                maxLength={80}
                autoFocus
                className="h-10 flex-1 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] placeholder:text-[#6E685F]/60 focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#18181B] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
              />
              <button
                type="submit"
                className="h-10 rounded-lg bg-[#181715] px-4 text-xs font-medium text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2F2D2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD8]"
              >
                Continue
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handlePost} className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span>
                Commenting as <strong className="font-medium text-[#181715] dark:text-[#F5F3EE]">{savedName}</strong>{' '}
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  className="ml-1 underline underline-offset-2 hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                >
                  (Change)
                </button>
              </span>
            </div>
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={bodyInput}
                onChange={(e) => setBodyInput(e.target.value)}
                placeholder="Write a note on this photograph…"
                maxLength={1200}
                className="flex-1 resize-none rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 py-2 text-sm text-[#181715] placeholder:text-[#6E685F]/60 focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#18181B] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
              />
              <button
                type="submit"
                disabled={submitting || !bodyInput.trim()}
                aria-label="Post comment"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#181715] text-[#FAF8F5] transition-colors hover:bg-[#2F2D2A] disabled:opacity-40 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD8]"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {error && <p className="mt-2 text-xs text-[#9F4A54] dark:text-[#E18993]">{error}</p>}
      </div>
    </div>
  );
}

interface CommentDrawerProps {
  open: boolean;
  photoFilename: string;
  comments: PhotoComment[];
  onClose: () => void;
  onSubmitComment: (authorName: string, body: string) => Promise<void>;
}

export function CommentDrawer({ open, photoFilename, comments, onClose, onSubmitComment }: CommentDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="Photo comments"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#E6E0D6] bg-[#FAF8F5] shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
      >
        <CommentPanelContent
          photoFilename={photoFilename}
          comments={comments}
          onSubmitComment={onSubmitComment}
          onClose={onClose}
        />
      </aside>
    </div>
  );
}
