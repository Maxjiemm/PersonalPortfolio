import { useLayoutEffect, useRef } from 'react';
import type { TextElement } from '../store/editorStore';
import type { TextEditGeometry } from './TextLayer';

interface TextInlineEditorProps {
  element: TextElement;
  geometry: TextEditGeometry;
  scale: number;
  onChange: (text: string) => void;
  onFinish: () => void;
  onCancel: () => void;
}

export function TextInlineEditor({
  element,
  geometry,
  scale,
  onChange,
  onFinish,
  onCancel,
}: TextInlineEditorProps) {
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const initialText = useRef(element.text);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.select();
  }, []);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.style.height = 'auto';
    editor.style.height = `${Math.max(geometry.height * scale, editor.scrollHeight)}px`;
  }, [element.text, geometry.height, scale]);

  return (
    <textarea
      ref={editorRef}
      className="text-inline-editor"
      aria-label="Edit canvas text"
      value={element.text}
      spellCheck={false}
      style={{
        left: geometry.x * scale,
        top: geometry.y * scale,
        width: geometry.width * scale,
        minHeight: geometry.height * scale,
        transform: `rotate(${geometry.rotation}deg)`,
        transformOrigin: 'top left',
        fontFamily: element.fontFamily,
        fontSize: element.fontSize * scale,
        fontWeight: element.fontWeight,
        color: element.fill,
        textAlign: element.align,
        letterSpacing: element.letterSpacing * scale,
        lineHeight: element.lineHeight,
        textTransform: element.uppercase ? 'uppercase' : 'none',
        opacity: element.opacity,
        textShadow: element.shadow
          ? `0 ${element.shadowBlur / 3 * scale}px ${element.shadowBlur * scale}px rgba(0,0,0,${element.shadowOpacity})`
          : 'none',
      }}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onFinish}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onChange(initialText.current);
          onCancel();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          onFinish();
        }
      }}
    />
  );
}
