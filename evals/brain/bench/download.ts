import { downloadDataset } from './dataset'

const which = process.argv.slice(2).filter((a) => a !== '--').at(-1)
if (which !== 'oracle' && which !== 's') {
  console.error('npm run eval:bench:dataset -- oracle   # 15 MB: only the chats that hold the answer\nnpm run eval:bench:dataset -- s        # 277 MB: about 50 chats per question')
  process.exit(1)
}
console.log(`[eval:bench] ${await downloadDataset(which)}`)
