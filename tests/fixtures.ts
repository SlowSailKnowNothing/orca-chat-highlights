// Handwritten CLI-shaped fixtures. Nothing is read from an account or a chat.
export const id = 'sample_chat_01'
export const at = Date.UTC(2026, 4, 18, 8)
export const title = '合成示例 · 城市观星手记'
export const workspace = '天文社'
export const rows = [
  { kind: 'chat', orcaSessionId: id, title, updatedAt: at, workspace, hostId: 'local', lastAssistantMessage: 'discard preview' },
  { kind: 'chat', orcaSessionId: 'sample_chat_02', title, updatedAt: at - 120000, workspace, hostId: 'local' },
  { kind: 'chat', orcaSessionId: 'sample_chat_03', title: '合成示例 · 读书小组', updatedAt: at - 3600000, workspace: '阅读' }
]
export const sample = { agents: rows, truncated: false }
export const bots = { bot: '观星社', chats: [
  { id, title: null, home: true, homeOf: 'owner', closed: false, lastActivityAt: at, lastAsked: 'skip request', lastSaid: 'skip reply' },
  { id: 'closed_demo', title: 'old', home: false, closed: true, reason: 'ended', lastActivityAt: at }
] }
export const user = (text: string) => ({ kind: 'message', role: 'user', text })
export const assistant = (text: string) => ({ kind: 'message', role: 'assistant', text })
export const phrase = '月亮从屋顶升起的时刻'
export const code = ['```ts', 'const sky = ["月亮", "金星", "🌕"]', 'console.log(sky.join(" · "))', '```'].join('\n')
export const dialogue = [
  user('第一次带孩子在城里看星星，选什么目标好？'),
  { kind: 'tool', name: 'demo' },
  assistant('先从月亮开始。选一个能看到东方的街角，记下月亮从屋顶升起的时刻。\n\n隔天回到同一个位置，看看它移动了多远。'),
  user('怎么让这次观察变成一份小小的记录？'),
  assistant('在纸上描出屋顶的轮廓，给每次看到的月亮标上日期。几天后，连起来就是一张月亮地图。'),
  user('还想收集不同颜色的星光。'),
  assistant('把星光画成色卡，旁边写下当时的天空和天气。'),
  user('能写一个小小的观星清单吗？'),
  assistant('用一个数组记录今晚的目标。\n\n' + code)
]
export function response(entries: unknown[], target = id, limited = false) {
  return { kind: 'chat', orcaSessionId: target, agent: 'sample', source: 'chat', limited, entries }
}
