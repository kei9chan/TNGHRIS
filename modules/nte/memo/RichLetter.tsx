import React, { useEffect, useRef } from 'react';
import { Editor, Extension, Node, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { parts } from './model';
const sectionNodes = parts.map(([key, title, hint]) =>
  Node.create({
    name: 'section_' + key,
    content: 'block+',
    isolating: true,
    defining: true,
    parseHTML: () => [{ tag: 'section[data-memo-part="' + key + '"]' }],
    renderHTML: () => ['section', { 'data-memo-part': key, 'data-title': title, 'data-hint': hint }, 0],
  }),
);
const documentNode = Node.create({
  name: 'doc',
  topNode: true,
  content: sectionNodes.map((n) => n.name).join(' '),
});
const indent = Extension.create({
  name: 'memoIndent',
  addGlobalAttributes() {
    return [
      {
        types: ['heading', 'paragraph'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (e) =>
              Math.min(6, Math.max(0, Math.round(parseFloat(e.style.marginLeft || '0') / 24) || 0)),
            renderHTML: (a) =>
              a.indent ? { style: 'margin-left:' + Math.min(6, a.indent) * 24 + 'px' } : {},
          },
        },
      },
    ];
  },
});
export function insertInPart(editor: Editor, key: string, content: JSONContent[], replaceEmpty = true) {
  let pos: number | undefined;
  editor.state.doc.forEach((node, off) => {
    if (node.type.name === 'section_' + key) pos = off + node.nodeSize - 1;
  });
  if (pos === undefined) return;
  const before = editor.state.doc.resolve(pos).nodeBefore;
  editor
    .chain()
    .focus()
    .insertContentAt(
      {
        from: pos - (replaceEmpty && before?.isTextblock && !before.content.size ? before.nodeSize : 0),
        to: pos,
      },
      content,
    )
    .run();
}
export function RichLetter({
  value,
  onUpdate,
  editorRef,
}: {
  value: JSONContent;
  onUpdate: (v: JSONContent) => void;
  editorRef: React.MutableRefObject<Editor | null>;
}) {
  const host = useRef<HTMLDivElement>(null),
    change = useRef(onUpdate);
  change.current = onUpdate;
  useEffect(() => {
    const editor = new Editor({
      element: host.current!,
      extensions: [
        documentNode,
        ...sectionNodes,
        indent,
        StarterKit.configure({
          document: false,
          heading: { levels: [2, 3] },
          link: false,
          code: false,
          codeBlock: false,
          horizontalRule: false,
          dropcursor: false,
          strike: false,
        }),
      ],
      content: value,
      editorProps: {
        attributes: {
          role: 'textbox',
          'aria-label': 'Notice of Decision memo',
          'aria-multiline': 'true',
          spellcheck: 'true',
        },
      },
      onUpdate: ({ editor: e }) => change.current(e.getJSON()),
    });
    editorRef.current = editor;
    return () => {
      editorRef.current = null;
      editor.destroy();
    };
  }, []);
  return <div ref={host} />;
}
export function FormatBar({ editorRef }: { editorRef: React.MutableRefObject<Editor | null> }) {
  function run(action: string) {
    const e = editorRef.current;
    if (!e) return;
    const c = e.chain().focus();
    switch (action) {
      case 'Bold':
        c.toggleBold().run();
        break;
      case 'Italic':
        c.toggleItalic().run();
        break;
      case 'Underline':
        c.toggleUnderline().run();
        break;
      case 'Heading':
        c.toggleHeading({ level: 3 }).run();
        break;
      case 'Bullets':
        c.toggleBulletList().run();
        break;
      case 'Numbering':
        c.toggleOrderedList().run();
        break;
      case 'Undo':
        c.undo().run();
        break;
      case 'Redo':
        c.redo().run();
        break;
      case 'Clear formatting':
        c.unsetAllMarks().clearNodes().updateAttributes('paragraph', { indent: 0 }).run();
        break;
      default: {
        const more = action === 'Indent';
        if (e.isActive('listItem')) {
          (more ? c.sinkListItem('listItem') : c.liftListItem('listItem')).run();
          break;
        }
        const type = e.isActive('heading') ? 'heading' : 'paragraph';
        c.updateAttributes(type, {
          indent: Math.min(6, Math.max(0, (e.getAttributes(type).indent || 0) + (more ? 1 : -1))),
        }).run();
      }
    }
  }
  return (
    <div className="memo-tools" role="toolbar" aria-label="Memo formatting">
      {[
        'Bold',
        'Italic',
        'Underline',
        'Heading',
        'Bullets',
        'Numbering',
        'Outdent',
        'Indent',
        'Undo',
        'Redo',
        'Clear formatting',
      ].map((s, i) => (
        <button
          type="button"
          key={s}
          aria-label={s}
          title={s}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run(s)}
        >
          {['𝐁', '𝑰', 'U̲', 'H', '• List', '1. List', '←', '→', '↶', '↷', 'Clear'][i]}
        </button>
      ))}
    </div>
  );
}
