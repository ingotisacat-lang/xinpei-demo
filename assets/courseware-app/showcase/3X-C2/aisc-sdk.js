/**
 * AISC 课件 SDK v2.1 — HTML 互动课件 ↔ 宿主通信（协议 docs/aisc-protocol-v2.md；v2.0-rc1 冻结 2026-09-03，v2.1 增量 2026-09-08）
 *
 * 线标签仍为 aisc:1（协议族标记，永不改）；版本走 ready.aiscVersion / init.protocol.accepted 协商。
 * v1 课件代码零改动可跑：所有 v1 公开 API（mode/tier/identity/locked/step 属性，state/response/media/
 * notify/learning/canNavigate 方法，onInit/onGoto/onReveal/onMedia/onLock 回调）签名与语义不变。
 * 本文件与交付包 SDK（aisc-sdk.js）公开 API 一致：v2.0-rc1 全部保留，v2.1 只加不改。
 *
 * 相对 v1（2026-07-09 版，119 行）的变更摘要——只加不改：
 *   [ready]    多带 aiscVersion:2, capabilities:['seq','snapshot','resume','degrade','media-pos','progress'], contentVersion?
 *   [init]     解析 protocol.accepted：缺失或 1 → 完全按 v1 行为（不管 seq、不发 resume、忽略 snapshot/degrade/ack/restore）；
 *              2 → 维护 lastSeq/epoch；init.snapshot 非空时以其 step/locked/revealed/media/custom 落位（一次落位，不重复回调）
 *   [seq]      accepted=2 下 goto/reveal/media/lock 带 seq：seq ≤ lastSeq 丢弃；seq > lastSeq+1 视为跳号 →
 *              先按绝对态应用该命令，再发 resume{lastSeq(跳号前), epoch}；无 seq 字段的命令按 v1 处理
 *   [snapshot] 新增下行：等价「不重载 iframe 的 init」——依次 onGoto / onReveal×n / onLock / onMedia / onSnapshot(snap)
 *   [ack]      新增下行：对 resume 的无缺口应答，只对齐 lastSeq
 *   [degrade]  新增下行：reason 非空 → 进入 frozen / readonly / local 三态之一；reason:null → 解除并自动发 resume；
 *              回调 onDegrade(reason, mode, since)；三态查询 sdk.degradeMode()、sdk.canSubmit()；
 *              frozen 下 canNavigate() 恒 false；frozen/readonly 下 response 入队，解除后原 clientId 重发
 *   [response] 自动带 clientId（uuid，同一 interactionId 重发不变；第 5 参可显式指定）；返回 clientId
 *   [state]    第 2 参可附 { media:{action,at}, custom:any }；custom 序列化 > 4096 字节则丢弃并 console.warn
 *   [工厂]     AISC.createSdk({ win }) 返回 { init, VERSION, SDK_VERSION }，供无浏览器环境注入 mock window 测试；
 *              默认导出 AISC.init 行为不变
 *
 * v2.1 增量（207 单 · PBL 宿主代存课件内部进度，一人一课一行）：
 *   [ready]    capabilities 追加 'progress'
 *   [save]     新增上行 ↑ save { state:any, version?:string, at:ts }：课件主动交存内部状态。
 *              SDK 内置 2s 去抖 + 最多 1 次/10s 节流；state 序列化 > 65536 字节丢弃并 console.warn；
 *              仅 accepted=2 且作答端（follow/group）外发，其余情况空转（teach/stage 无个人进度）
 *   [restore]  新增下行 ↓ restore { state:any|null, savedAt:ts|null }：宿主在 init/snapshot 之后、课件 ready 后立即发一次；
 *              state:null = 无存档。回调 onRestore(state, savedAt)；回调返回后 SDK 自动回 ↑ restored { ok:true }
 *              （回调抛错 → ok:false）。accepted=1（v1 宿主）永不到达
 *   [restored] 新增上行 ↑ restored { ok:boolean }（课件确认已应用；可选，SDK 代发）
 *   [方法]     sdk.save(state[, { version }])、sdk.onRestore(cb)（晚于 restore 到达时注册也会立即补回调一次）
 *
 * [286 · SYS-1 → v2.2] 课件里出的题走系统互动（下行 ↓ exercise）：
 *   [ready]    多带 exercises:[{id,step,kind}]（题库清单，由 opts.exercises 传入；只是给宿主核对用，
 *              **不含题干与答案**——题干与答案永远在服务端私有题库里）
 *   [exercise] 新增下行 ↓ exercise { exerciseId, interactionId, phase:'open'|'closed', progress:{answered,total}|null }：
 *              open = 老师已把这道题发给全班（进度是「已收到 n / N 份作答」）；closed = 已收卷，
 *              紧接着会有 reveal 带结果。follow/group 端收到的 progress 恒为 null。
 *              回调 onExercise(ex)；与 reveal 一样过 seq 门，accepted=1（v1 宿主）永不到达。
 *   [reveal]   result 里多一个可选 revealText（收卷时由服务端生成的解释文案，已渲染好正确率）。
 *              没这个字段的宿主照旧显示 counts/total/correctRate。
 *
 * 用法（课件侧，v1 部分原样）：
 *   const sdk = AISC.init({
 *     steps: 15, title: '什么是人工智能', interactions: [{ id: 'ai-or-not', kind: 'choice-set' }],
 *     exercises: [{ id: 'Q2-1', step: 1, kind: 'quiz' }],   // v2.2 可选：题库清单（不给就不声明 exercise 能力）
 *     contentVersion: '1.2.0',         // v2 可选：课件包版本，宿主 rc1 暂不校验；v2.1 亦作 save.version 缺省值
 *     onInit:   (ctx)  => {},          // 宿主回执：{ mode, tier, step, locked, identity, protocol:{accepted} }
 *     onGoto:   (step) => {},          // 跳转指令（含 init / snapshot 后的落位）
 *     onReveal: (interactionId, result) => {},
 *     onLock:   (locked) => {},
 *     onMedia:  (action, at, ts) => {},   // v2 多一个 ts（宿主发出时刻 epoch ms，可折算追赶量；v1 宿主为 undefined）
 *     onSnapshot: (snap) => {},        // v2：snapshot 落位后回调（step/revealed/locked/media 已由上面各回调应用）
 *     onDegrade:  (reason, mode, since) => {},   // v2：reason 为 null 表示解除，mode 同时为 null
 *     onRestore:  (state, savedAt) => {},        // v2.1：宿主塞回上次存档；state 为 null 表示无存档
 *     onExercise: (ex) => {},                    // v2.2：宿主告知「这道题已发给全班 / 已收卷」并附进度
 *                                                //       ex = { exerciseId, interactionId, phase, progress }
 *   })
 *   sdk.state(step[, { media, custom }])          // 仅 teach：步进上报（v2 可顺带媒体位置与 ≤4KB 自定义态）
 *   sdk.response(interactionId, kind, answer, elapsedMs[, clientId])  // follow/group：作答；返回 clientId
 *   sdk.media(action, at) / sdk.notify(level, text) / sdk.learning(name, payload) / sdk.canNavigate()
 *   sdk.degradeMode()   // 'frozen' | 'readonly' | 'local' | null
 *   sdk.canSubmit()     // 非 frozen/readonly 且为作答端
 *   sdk.resume()        // 手动请求对齐（一般不需要：跳号与解除降级时 SDK 自动发）
 *   sdk.protocol()      // { accepted, lastSeq, epoch }
 *   sdk.save(state[, { version }])   // v2.1：交存内部进度（去抖/节流/64KB 上限由 SDK 负责）；返回 true=已受理
 *   sdk.onRestore(cb)   // v2.1：另一种注册方式（与 opts.onRestore 二选一即可）
 *   sdk.answer(exerciseId, payload)  // v2.3/v2.4：挂件成绩直提。payload = 下标 | {choice} | {choices:[]} | {score}
 *
 * [321 · K55/K56 → v2.4] 题型扩展（**纯增量，v2.3 调用一字不改**）：
 *   [answer]   上行 ↑ answer 的载荷从单一 choice 扩成三选一：
 *                { exerciseId, choice:n }        单选（v2.3 老形状）
 *                { exerciseId, choices:[0,2] }   多选（升序去重；宿主按「全对才算对」判，不给部分分）
 *                { exerciseId, score:87.5 }      分数（0–100，一位小数；宿主按题目分段刀口分段）
 *              挂件该用哪一种由**题库里那道题的 kind** 决定（multi → choices、score → score），
 *              课件不必也不应自己判分——对错与分段一律服务端按题库算。
 *   [ready]    exercises[].kind 可为 quiz / poll / multi / score（宿主只拿来核对，仍不含题干与答案）
 *
 * 四模式：teach（控制台，步进权威）/ stage（放映镜像）/ follow（学生 L3）/ group（组机 L1）。
 * 单机预览：无宿主（直接打开/试播裸页）时 800ms 未收到 init → 自入 teach 模式（accepted=1）。
 * 校验：opaque origin 下 event.origin === 'null'，故以 event.source === window.parent 认宿主。
 */
(function (global) {
  'use strict'
  var VERSION = 1            // 线标签（协议族），永不改
  var SDK_VERSION = 2        // 申报版本 ready.aiscVersion（v2.1 仍为 2：小版本靠 capabilities 协商）
  var SDK_RELEASE = '2.4'    // 本文件版本（仅供日志/自检）；2.3 = [319 · SYS-2] 上行 answer；2.4 = [321] answer 吃 choices/score
  var CAPABILITIES = ['seq', 'snapshot', 'resume', 'degrade', 'media-pos', 'progress', 'exercise', 'answer']
  var CUSTOM_MAX_BYTES = 4096
  var SAVE_MAX_BYTES = 65536        // v2.1 save.state 序列化上限
  var SAVE_DEBOUNCE_MS = 2000       // v2.1 去抖：最后一次 save() 后 2s 才外发
  var SAVE_MIN_INTERVAL_MS = 10000  // v2.1 节流：两次外发至少间隔 10s
  var DEGRADE_MODES = { frozen: 1, readonly: 1, local: 1 }

  function utf8Bytes (s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length
    var n = 0
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3
    }
    return n
  }

  function uuid () {
    var c = (typeof crypto !== 'undefined') ? crypto : (global && global.crypto)
    if (c && typeof c.randomUUID === 'function') return c.randomUUID()
    var bytes = new Array(16)
    if (c && typeof c.getRandomValues === 'function') { var u = new Uint8Array(16); c.getRandomValues(u); for (var i = 0; i < 16; i++) bytes[i] = u[i] }
    else for (var j = 0; j < 16; j++) bytes[j] = Math.floor(Math.random() * 256)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    var h = ''
    for (var k = 0; k < 16; k++) { h += (bytes[k] < 16 ? '0' : '') + bytes[k].toString(16); if (k === 3 || k === 5 || k === 7 || k === 9) h += '-' }
    return h
  }

  function warn () {
    try { if (global.console && global.console.warn) global.console.warn.apply(global.console, arguments) } catch { /* 无 console */ }
  }

  function makeInit (win) {
    return function init (opts) {
      opts = opts || {}
      var inited = false
      var accepted = 1            // 协商结果：1 = v1 行为；2 = v2 行为
      var lastSeq = 0
      var epoch = 0
      var resumePending = false   // 已发 resume 未收 snapshot/ack 时不再重复发
      var degradeMode = null      // 'frozen' | 'readonly' | 'local' | null
      var clientIds = {}          // interactionId → clientId（同题重发不变）
      var pending = []            // frozen/readonly 期间被扣下的 response，解除后原样重发
      /* v2.1 progress */
      var saveTimer = null        // 去抖/节流定时器
      var saveQueued = null       // 待外发的 { state, version }（只留最新）
      var lastSaveSentAt = 0      // 上次外发 save 的时刻（节流基准）
      var restoreCb = opts.onRestore || null
      var restoreSeen = null      // 已到达但尚无回调的 restore（晚注册补回调）

      var api = {
        mode: null, tier: null, identity: null, locked: true, step: 0,
        /** 课件内部步进上报。teach=权威步进（宿主扇出全场）；
            follow/group 解锁自主浏览时带 local:true 上报（宿主仅用于「跟随老师」按钮浮现，不上行全场）。
            v2：第 2 参 extra = { media:{action,at}, custom:any }（仅 teach 上行携带；custom > 4KB 丢弃）。 */
        state: function (step, extra) {
          api.step = step
          if (api.mode === 'teach') send(withExtra({ type: 'state', step: step }, extra))
          else if ((api.mode === 'follow' || api.mode === 'group') && !api.locked) send({ type: 'state', step: step, local: true })
        },
        /** 作答上报（follow/group；teach/stage 调用会被宿主丢弃，课件侧不必防御）。
            v2：自动带 clientId（同一 interactionId 重发不变），返回该 clientId；
            frozen/readonly 下不外发、入队，降级解除后原 clientId 自动重发。 */
        response: function (interactionId, kind, answer, elapsedMs, clientId) {
          if (clientId) clientIds[interactionId] = String(clientId)
          else if (!clientIds[interactionId]) clientIds[interactionId] = uuid()
          var msg = { type: 'response', interactionId: interactionId, kind: kind, answer: answer, elapsedMs: elapsedMs == null ? null : elapsedMs, clientId: clientIds[interactionId] }
          if (degradeMode === 'frozen' || degradeMode === 'readonly') {
            for (var i = pending.length - 1; i >= 0; i--) if (pending[i].interactionId === interactionId) pending.splice(i, 1)
            pending.push(msg)
            warn('[AISC] response 已入队（降级 ' + degradeMode + '），解除后重发 clientId=' + msg.clientId)
          } else send(msg)
          return msg.clientId
        },
        /** [319 · SYS-2] 课件挂件成绩直提：把已算出的结局作为**一次正常的 A 类作答**交上去（仅 follow/group；teach/stage 空转）。
            exerciseId 是题库里的题号（不是运行期 interactionId——课件不该知道后者）；choice 是选项下标。
            时机：**一局结束就调**，不必等老师发题——宿主学生端把它记为本卡待提交结果，老师发这道题时自动替学生交
            （老师发题那一刻学生端会切成系统题卡、课件 iframe 卸载，所以「等 open 再交」在真机上根本收不到）。
            闸在宿主：只在该 exerciseId 的互动 open 且 interactionId 一致时提交；对错仍由服务端题库判。
            v1 宿主（accepted=1）收到会落进 default 静默分支，无害；本端 accepted!==2 直接空转。 */
        /** [321 · K55/K56 · v2.4] 第二个参数从「选项下标」扩成三选一的载荷，**老调用一字不改照旧可用**：
              sdk.answer('Q1', 2)                  // 单选：选项下标（v2.3 老口径）
              sdk.answer('Q1', { choice: 2 })      // 同上，显式写法
              sdk.answer('Q1', { choices: [0,2] }) // 多选：下标集合（宿主按「全对才算对」判）
              sdk.answer('Q1', { score: 87.5 })    // 分数：0–100（宿主按题目的分段刀口分段）
            三者互斥，给多个以 choices > score > choice 为序取第一个合法的。
            越界/非数一律**本端就拒**（返回 false 并 warn）：错误的分数比没有分数更难查。 */
        answer: function (exerciseId, payload) {
          if (api.mode !== 'follow' && api.mode !== 'group') return false
          if (accepted !== 2) return false
          if (!exerciseId) { warn('[AISC] answer 缺 exerciseId'); return false }
          var p = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : { choice: payload }
          var msg = { type: 'answer', exerciseId: String(exerciseId) }

          if (p.choices !== undefined) {
            var raw = Array.isArray(p.choices) ? p.choices : [p.choices]
            var set = {}
            var list = []
            for (var i = 0; i < raw.length; i++) {
              var v = Number(raw[i])
              if (!isFinite(v) || v < 0 || Math.floor(v) !== v) { warn('[AISC] answer.choices 含非法下标', p.choices); return false }
              if (!set[v]) { set[v] = 1; list.push(v) }
            }
            if (!list.length) { warn('[AISC] answer.choices 不能为空'); return false }
            list.sort(function (a, b) { return a - b })
            msg.choices = list
          } else if (p.score !== undefined) {
            var s = Number(p.score)
            if (!isFinite(s) || s < 0 || s > 100) { warn('[AISC] answer.score 须为 0–100', p.score); return false }
            msg.score = Math.round(s * 10) / 10
          } else {
            var c = Number(p.choice)
            if (!isFinite(c) || c < 0 || Math.floor(c) !== c) { warn('[AISC] answer 参数不合法', exerciseId, payload); return false }
            msg.choice = c
          }
          send(msg)
          return true
        },
        /** 视频播控上报（仅 teach，播控权威与步进权威同源） */
        media: function (action, at) {
          if (api.mode !== 'teach') return
          send({ type: 'media', action: action, at: at == null ? null : at })
        },
        notify: function (level, text) { send({ type: 'notify', level: level || 'info', text: String(text || '') }) },
        /** A1-2/A1-3 学习遥测上行（follow/group；宿主经 learning-sdk 队列转发服务端；
            teach/stage 端宿主直接丢弃。name 须为 ARC-021 注册事件，未注册服务端拒收） */
        learning: function (name, payload) {
          if (api.mode !== 'follow' && api.mode !== 'group') return
          send({ type: 'learning', name: String(name || ''), payload: payload || {} })
        },
        /** 本地导航许可：teach 恒可；follow/group 看锁；stage 恒不可。v2：frozen 下恒不可 */
        canNavigate: function () {
          if (degradeMode === 'frozen') return false
          return api.mode === 'teach' || ((api.mode === 'follow' || api.mode === 'group') && !api.locked)
        },
        /* ── v2 新增 ── */
        /** 降级三态：'frozen'（禁导航禁作答）| 'readonly'（可看不可交）| 'local'（本地作答，宿主缓存待补传）| null */
        degradeMode: function () { return degradeMode },
        /** 作答许可：作答端（follow/group）且非 frozen/readonly */
        canSubmit: function () {
          return (api.mode === 'follow' || api.mode === 'group') && degradeMode !== 'frozen' && degradeMode !== 'readonly'
        },
        /** 手动请求对齐；accepted=1 时空转 */
        resume: function () { sendResume(true) },
        protocol: function () { return { accepted: accepted, lastSeq: lastSeq, epoch: epoch } },
        /** 待重发作答数（frozen/readonly 期间入队的 response） */
        pending: function () { return pending.length },
        /* ── v2.1 新增（PBL 宿主代存） ── */
        /** 交存课件内部进度：仅 accepted=2 且 follow/group 外发；2s 去抖 + 10s 节流；序列化 > 64KB 丢弃并 warn。
            返回 true = 已受理（进入去抖队列），false = 被丢弃/空转。 */
        save: function (state, extra) {
          if (accepted !== 2 || !inited) return false
          if (api.mode !== 'follow' && api.mode !== 'group') return false
          var s
          try { s = JSON.stringify(state === undefined ? null : state) } catch { s = null }
          if (s == null) { warn('[AISC] save.state 不可序列化，已丢弃'); return false }
          var n = utf8Bytes(s)
          if (n > SAVE_MAX_BYTES) { warn('[AISC] save.state 超过 ' + SAVE_MAX_BYTES + ' 字节（' + n + '），已丢弃'); return false }
          var version = extra && extra.version != null ? String(extra.version) : (opts.contentVersion != null ? String(opts.contentVersion) : null)
          saveQueued = { state: state === undefined ? null : state, version: version }
          scheduleSave(SAVE_DEBOUNCE_MS)
          return true
        },
        /** 注册 restore 回调（与 opts.onRestore 等价）；若 restore 已先到，立即补回调一次 */
        onRestore: function (cb) {
          restoreCb = typeof cb === 'function' ? cb : null
          if (restoreCb && restoreSeen) { var r = restoreSeen; restoreSeen = null; deliverRestore(r) }
        },
        /** 待外发的 save 是否存在（测试/自检用） */
        savePending: function () { return !!saveQueued },
      }

      function scheduleSave (delay) {
        if (saveTimer) clearTimeout(saveTimer)
        saveTimer = setTimeout(flushSave, delay)
      }
      function flushSave () {
        saveTimer = null
        if (!saveQueued) return
        var now = Date.now()
        var wait = SAVE_MIN_INTERVAL_MS - (now - lastSaveSentAt)
        if (lastSaveSentAt && wait > 0) { scheduleSave(wait); return }   // 节流：推迟到窗口期结束，只发最新
        var q = saveQueued; saveQueued = null
        lastSaveSentAt = now
        var msg = { type: 'save', state: q.state, at: now }
        if (q.version != null) msg.version = q.version
        send(msg)
      }
      function deliverRestore (d) {
        var state = d.state === undefined ? null : d.state
        var savedAt = d.savedAt == null ? null : d.savedAt
        var ok = true
        try { restoreCb(state, savedAt) } catch (e) { ok = false; warn('[AISC] onRestore 抛错，restored.ok=false', e) }
        send({ type: 'restored', ok: ok })
      }
      function applyRestore (d) {
        if (restoreCb) deliverRestore(d)
        else restoreSeen = d
      }

      function withExtra (msg, extra) {
        if (!extra || typeof extra !== 'object') return msg
        if (extra.media && typeof extra.media === 'object') msg.media = { action: extra.media.action, at: extra.media.at == null ? null : extra.media.at }
        if (extra.custom !== undefined) {
          var s
          try { s = JSON.stringify(extra.custom) } catch { s = null }
          if (s == null) warn('[AISC] state.custom 不可序列化，已丢弃')
          else if (utf8Bytes(s) > CUSTOM_MAX_BYTES) warn('[AISC] state.custom 超过 ' + CUSTOM_MAX_BYTES + ' 字节（' + utf8Bytes(s) + '），已丢弃')
          else msg.custom = extra.custom
        }
        return msg
      }

      function send (msg) {
        try { win.parent.postMessage(Object.assign({ aisc: VERSION }, msg), '*') } catch { /* 宿主缺席 */ }
      }

      function sendResume (force) {
        if (accepted !== 2 || !inited) return
        if (resumePending && !force) return
        resumePending = true
        send({ type: 'resume', lastSeq: lastSeq, epoch: epoch })
      }

      function flushPending () {
        if (degradeMode === 'frozen' || degradeMode === 'readonly') return
        var q = pending; pending = []
        for (var i = 0; i < q.length; i++) send(q[i])
      }

      /** 统一落位：init 与 snapshot 共用。src = { step, locked, revealed[], media?, custom? } */
      function applyState (src, isInit) {
        api.locked = src.locked !== false
        api.step = src.step || 0
        if (isInit && opts.onInit) opts.onInit({ mode: api.mode, tier: api.tier, step: api.step, locked: api.locked, identity: api.identity, protocol: { accepted: accepted } })
        if (opts.onGoto) opts.onGoto(api.step)
        var revealed = src.revealed || []
        for (var i = 0; i < revealed.length; i++) {
          if (opts.onReveal) opts.onReveal(revealed[i].interactionId, revealed[i].result)
        }
        if (!isInit && opts.onLock) opts.onLock(api.locked)
        if (src.media && opts.onMedia) opts.onMedia(src.media.action, src.media.at == null ? null : src.media.at, src.media.ts)
      }

      function applyInit (d) {
        inited = true
        api.mode = d.mode
        api.tier = d.tier || null
        api.identity = d.identity || null
        var p = d.protocol
        accepted = (p && typeof p === 'object' && p.accepted === 2) ? 2 : 1
        var snap = null
        if (accepted === 2) {
          lastSeq = typeof d.seq === 'number' ? d.seq : 0
          epoch = typeof d.epoch === 'number' ? d.epoch : 0
          resumePending = false
          if (d.snapshot && typeof d.snapshot === 'object') {
            snap = d.snapshot
            if (typeof snap.seq === 'number' && snap.seq > lastSeq) lastSeq = snap.seq
            if (typeof snap.epoch === 'number') epoch = snap.epoch
          }
        }
        var eff = snap
          ? { step: snap.step != null ? snap.step : d.step, locked: snap.locked != null ? snap.locked : d.locked, revealed: snap.revealed || d.revealed, media: snap.media || null, custom: snap.custom }
          : { step: d.step, locked: d.locked, revealed: d.revealed }
        applyState(eff, true)
        if (snap && opts.onSnapshot) opts.onSnapshot(snap)
      }

      function applySnapshot (snap) {
        if (typeof snap.seq === 'number') lastSeq = snap.seq
        if (typeof snap.epoch === 'number') epoch = snap.epoch
        resumePending = false
        applyState({ step: snap.step, locked: snap.locked, revealed: snap.revealed, media: snap.media }, false)
        if (opts.onSnapshot) opts.onSnapshot(snap)
      }

      /** seq 门：返回 true = 应用该命令；false = 丢弃 */
      function seqGate (d) {
        if (accepted !== 2 || typeof d.seq !== 'number') return true
        if (d.seq <= lastSeq) return false
        var gap = d.seq > lastSeq + 1
        var before = lastSeq
        lastSeq = d.seq
        if (gap) {
          // 绝对态命令先应用，再以跳号前的位点请求对齐（宿主判 gap → snapshot）
          if (!resumePending) { resumePending = true; send({ type: 'resume', lastSeq: before, epoch: epoch }) }
        }
        return true
      }

      function applyDegrade (d) {
        var reason = d.reason == null ? null : String(d.reason)
        var mode = reason == null ? null : (DEGRADE_MODES[d.mode] ? d.mode : 'frozen')
        degradeMode = mode
        if (opts.onDegrade) opts.onDegrade(reason, mode, d.since == null ? null : d.since)
        if (reason == null) { sendResume(true); flushPending() }
        else if (mode === 'local') flushPending()
      }

      win.addEventListener('message', function (ev) {
        var d = ev.data
        if (!d || d.aisc !== VERSION) return
        if (ev.source !== win.parent) return   // 只认宿主（opaque origin 下 origin 恒为 'null'，以引用相等校验）
        switch (d.type) {
          case 'init': applyInit(d); break
          case 'goto':
            if (!inited || !seqGate(d)) break
            api.step = d.step || 0
            if (opts.onGoto) opts.onGoto(api.step)
            break
          case 'reveal': if (inited && seqGate(d) && opts.onReveal) opts.onReveal(d.interactionId, d.result); break
          /* [286 · v2.2] 课件题已发给全班 / 已收卷。与 reveal 同过 seq 门、同属 v2 下行。 */
          case 'exercise': if (inited && accepted === 2 && seqGate(d) && opts.onExercise) opts.onExercise(d); break
          case 'media': if (inited && seqGate(d) && opts.onMedia) opts.onMedia(d.action, d.at, d.ts); break
          case 'lock':
            if (!inited || !seqGate(d)) break
            api.locked = !!d.locked
            if (opts.onLock) opts.onLock(api.locked)
            break
          /* ── v2 下行：accepted=1 时一律静默 ── */
          case 'snapshot': if (inited && accepted === 2 && d && typeof d === 'object') applySnapshot(d); break
          case 'ack':
            if (inited && accepted === 2) { resumePending = false; if (typeof d.seq === 'number' && d.seq > lastSeq) lastSeq = d.seq }
            break
          case 'degrade': if (inited && accepted === 2) applyDegrade(d); break
          /* ── v2.1 下行：宿主塞回上次存档（accepted=1 永不到达；到了也静默） ── */
          case 'restore': if (inited && accepted === 2) applyRestore(d); break
          default: break   // 未知 type 静默（向前兼容：之后只加字段/加 type，不改语义）
        }
      })

      function announce () {
        var ready = { type: 'ready', steps: opts.steps || 1, title: opts.title || (win.document && win.document.title) || '', interactions: opts.interactions || [], aiscVersion: SDK_VERSION, capabilities: CAPABILITIES.slice() }
        /* [286 · v2.2] 题库清单只上报 {id, step, kind}——**绝不**带题干与答案：
           答案是服务端的私有资产，课件里连题干全文都不该有（见 4S 包 aisc.json 的 teacherOnly 约定）。
           宿主拿它与已入库题库比对，不一致只 console.warn（以已入库题库为准，不阻断课堂）。 */
        if (Array.isArray(opts.exercises)) {
          ready.exercises = opts.exercises.map(function (x) { return { id: x.id, step: x.step, kind: x.kind } })
        }
        if (opts.contentVersion != null) ready.contentVersion = String(opts.contentVersion)
        send(ready)
        // 单机预览兜底：无宿主（顶层打开）且 800ms 未收 init → 自入 teach
        setTimeout(function () {
          if (!inited && win.parent === win) applyInit({ mode: 'teach', tier: null, step: 0, locked: false })
        }, 800)
      }
      var rs = win.document ? win.document.readyState : 'complete'
      if (rs === 'complete' || rs === 'interactive') announce()
      else win.document.addEventListener('DOMContentLoaded', announce)

      return api
    }
  }

  var AISC = {
    VERSION: VERSION, SDK_VERSION: SDK_VERSION, SDK_RELEASE: SDK_RELEASE, CAPABILITIES: CAPABILITIES.slice(),
    init: makeInit(global),
    /** 可注入窗口的工厂（测试/无浏览器环境）：AISC.createSdk({ win }).init(opts) */
    createSdk: function (o) { var w = (o && o.win) || global; return { init: makeInit(w), VERSION: VERSION, SDK_VERSION: SDK_VERSION, SDK_RELEASE: SDK_RELEASE } },
  }
  global.AISC = AISC
  if (typeof module !== 'undefined' && module.exports) module.exports = AISC
})(typeof window !== 'undefined' ? window : globalThis)
