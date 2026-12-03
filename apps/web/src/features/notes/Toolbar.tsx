import { useEditorState, type Editor } from "@tiptap/react";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { useT } from "../../app/i18n";
import { notesMessages } from "./messages";

const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

/**
 * The editor's schema: Tiptap's StarterKit and checklists (TaskList,
 * TaskItem), the same nodes and marks core keeps (infrastructure/note-doc.ts). Links: http(s) and mailto only,
 * opened in a new tab, never by a click while editing.
 */
export const EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    link: {
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      defaultProtocol: "https",
      isAllowedUri: (url) => SAFE_HREF.test(url),
      HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
    },
  }),
  TaskList,
  // items may hold lists of their own; a tick is an edit like any other
  TaskItem.configure({ nested: true }),
];

type Tool = {
  key: string;
  label: string;
  /** what a screen reader says */
  name: string;
  active?: boolean;
  disabled?: boolean;
  run: () => void;
};

/** The formatting toolbar: every button says whether it is on (aria-pressed). */
export function Toolbar({ editor }: { editor: Editor }) {
  const t = useT(notesMessages);
  const [linking, setLinking] = useState(false);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"),
      quote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
      link: e.isActive("link"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();

  const groups: Tool[][] = [
    [
      { key: "b", label: "B", name: t("bold"), active: s.bold, run: () => chain().toggleBold().run() },
      { key: "i", label: "I", name: t("italic"), active: s.italic, run: () => chain().toggleItalic().run() },
      { key: "u", label: "U", name: t("underline"), active: s.underline, run: () => chain().toggleUnderline().run() },
      { key: "s", label: "S", name: t("strike"), active: s.strike, run: () => chain().toggleStrike().run() },
      { key: "code", label: t("code"), name: t("inlineCode"), active: s.code, run: () => chain().toggleCode().run() },
    ],
    [
      { key: "h1", label: "H1", name: t("h1"), active: s.h1, run: () => chain().toggleHeading({ level: 1 }).run() },
      { key: "h2", label: "H2", name: t("h2"), active: s.h2, run: () => chain().toggleHeading({ level: 2 }).run() },
      { key: "h3", label: "H3", name: t("h3"), active: s.h3, run: () => chain().toggleHeading({ level: 3 }).run() },
    ],
    [
      { key: "ul", label: t("list"), name: t("bulletList"), active: s.bullet, run: () => chain().toggleBulletList().run() },
      { key: "ol", label: "1.2.", name: t("numbered"), active: s.ordered, run: () => chain().toggleOrderedList().run() },
      { key: "task", label: t("todo"), name: t("checklist"), active: s.task, run: () => chain().toggleTaskList().run() },
      { key: "quote", label: t("quote"), name: t("quote"), active: s.quote, run: () => chain().toggleBlockquote().run() },
      { key: "pre", label: t("block"), name: t("codeBlock"), active: s.codeBlock, run: () => chain().toggleCodeBlock().run() },
      { key: "hr", label: t("rule"), name: t("hr"), run: () => chain().setHorizontalRule().run() },
    ],
    [{ key: "link", label: t("link"), name: t("link"), active: s.link, run: () => setLinking(true) }],
    [
      { key: "undo", label: t("undo"), name: t("undo"), disabled: !s.canUndo, run: () => chain().undo().run() },
      { key: "redo", label: t("redo"), name: t("redo"), disabled: !s.canRedo, run: () => chain().redo().run() },
    ],
  ];

  return (
    <>
      <div className="notes-toolbar" role="toolbar" aria-label={t("formatting")}>
        {groups.map((g, i) => (
          <div className="notes-tools" key={i}>
            {g.map((tool) => (
              <button
                key={tool.key}
                type="button"
                className={`btn btn-icon notes-tool notes-tool-${tool.key}`}
                aria-label={tool.name}
                title={tool.name}
                aria-pressed={tool.active === undefined ? undefined : tool.active}
                disabled={tool.disabled}
                // keep the selection in the editor
                onMouseDown={(e) => e.preventDefault()}
                onClick={tool.run}
              >
                {tool.label}
              </button>
            ))}
          </div>
        ))}
      </div>
      {linking && <LinkDialog editor={editor} onClose={() => setLinking(false)} />}
    </>
  );
}

/** Asks for the link's address; an empty one removes the link. */
function LinkDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const t = useT(notesMessages);
  const current = (editor.getAttributes("link").href as string | undefined) ?? "";
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const done = () => {
    const raw = value.trim();
    if (!raw) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      onClose();
      return;
    }
    // "example.org" or "name@example.org" without a scheme
    const href = SAFE_HREF.test(raw)
      ? raw
      : /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(raw)
        ? `mailto:${raw}`
        : /^[a-z][a-z0-9+.-]*:/i.test(raw)
          ? null
          : `https://${raw}`;
    if (!href) {
      setError(t("badLink"));
      return;
    }
    const chain = editor.chain().focus().extendMarkRange("link");
    if (editor.state.selection.empty && !editor.isActive("link")) {
      // nothing selected: insert the address itself as the link text
      chain
        .insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href } }] })
        .run();
    } else {
      chain.setLink({ href }).run();
    }
    onClose();
  };

  return (
    <Dialog
      title={current ? t("editLink") : t("addLink")}
      onClose={onClose}
      onSubmit={done}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary">
            {value.trim() ? t("setLink") : current ? t("removeLink") : t("done")}
          </button>
        </>
      }
    >
      <div className={`field${error ? " is-error" : ""}`}>
        <label className="label" htmlFor={inputId}>
          {t("address")}
        </label>
        <input
          ref={input}
          id={inputId}
          className="input mono"
          type="text"
          inputMode="url"
          autoComplete="off"
          placeholder="https://"
          aria-invalid={error ? true : undefined}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
        />
        {error ? <span className="field-error">{error}</span> : <span className="help">{t("emptyRemoves")}</span>}
      </div>
    </Dialog>
  );
}
