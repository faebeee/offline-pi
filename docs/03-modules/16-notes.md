# Notes

Notes (`/notes`) is a notebook for everyone with an account: notes in a
tree, each with a title and text with simple formatting. Use it for plans,
contact lists, instructions, logs of what happened, anything that is more
than a board post.

## Writing

- **New note** adds a note at the top; **+** next to a note adds one
  inside it. Notes can be nested 16 levels deep.
- The toolbar formats the text: bold, italic, underline, strikethrough,
  code, headings, bulleted and numbered lists, checklists, quotes, code
  blocks, a line, and links (http, https or email).
- **To-do** makes a checklist: tick an item when it is done (it is struck
  through and saved like any other change, so everyone sees it). Enter adds
  the next item, Tab moves an item into the one above (a sub-list), and
  To-do again turns the list back into text. Mission briefings use the same
  editor, so they can have checklists too.
- Everything is saved as you type; the editor shows when it was saved.
  If saving fails (the Pi was out of reach), it says so and tries again
  with **Retry**.
- **Move** puts a note (with everything inside it) into another note or at
  the top.
- **Delete** removes the note and every note inside it. Admins can delete
  any note, everyone else the notes they created, as long as every note
  inside was created by them too.

Everyone with an account sees and edits all notes. When two people edit
the same note at the same time, the one who saves last wins; the editor
says when a note changed elsewhere and offers to reload it.

## Sharing with other outposts

Each note has the switch **Share with paired outposts**. Only notes with
it on are sent to, and changed by, other outposts when they sync (see
[Sync](15-sync.md)); everything else stays on this outpost. Only whoever
created the note, and admins, can switch it. A note added
inside a shared note is shared too, unless you switch it off.

- Sync must also share **Notes** with that device (Send and Receive on
  the Sync screen).
- A note changed on both outposts keeps the later change, for the whole
  note.
- Deleting a shared note deletes it on the other outpost at the next sync.
- Notes from another outpost show `from <name>`. Switch sharing off on such
  a note to keep your copy as it is: it no longer takes changes from the
  other outpost, and yours no longer go there.
- A shared note inside a note that isn't shared shows at the top level on
  the other outpost.

## Good to know

- Notes are kept in `CORE_DATA_DIR/notes.json`; back it up (see
  [Backup and restore](../04-operations/03-backup-and-restore.md)).
- A note can be about 200 KB of text; at most 5000 notes, and all of them
  together at most 32 MB (`NOTES_MAX_MB`). Past that, new and longer notes
  are refused until old ones are deleted or shortened.
- Pictures and files can't be put into a note; keep them in
  [Files](11-files.md) and write where they are.

## See also

- [Board](12-board.md), [Files](11-files.md), [Sync](15-sync.md)
