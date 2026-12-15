import z from "@deepseek-ai/schemastery"
const S = z.object({
  dailySnapshot: z.boolean().default(false),
  snapshotTime: z.string().default("23:00"),
  showBrowser: z.boolean().default(true),
  frames: z.natural().default(9),
})
const a = S({})
console.log("S({}) =", JSON.stringify(a), typeof a.dailySnapshot)
const b = S({ dailySnapshot: false, snapshotTime: "23:00", showBrowser: true, frames: 9 })
console.log("explicit false =", JSON.stringify(b))
const c = S({ dailySnapshot: "false" })
console.log("string false =", JSON.stringify(c))
