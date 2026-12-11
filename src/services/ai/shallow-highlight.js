import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const key = new PluginKey('shallow-writing-range')
export const ShallowHighlight = Extension.create({
  name: 'shallowWritingRange',
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, current) {
          const range = transaction.getMeta(key)
          if (range === undefined && !transaction.docChanged) return current
          if (range?.to > range?.from) {
            return DecorationSet.create(transaction.doc, [
              Decoration.inline(range.from, range.to, { class: 'shallow-writing-range' }),
            ])
          }
          return DecorationSet.empty
        },
      },
      props: { decorations: state => key.getState(state) },
    })]
  },
})
export function showShallowHighlight(editor, range) {
  if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, range || null).setMeta('addToHistory', false))
}
