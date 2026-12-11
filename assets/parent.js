/* parent.js — 家长只读证据页脚本。
 * [260] 原先内联在 parent.html 里；生产 CSP 是 script-src 'self'（server/middleware/securityHeaders.js），
 * 内联脚本被浏览器整段拒执行，页面永远停在「正在打开学习成果…」（R5 S7-03）。
 * 外置成同源文件即可，逻辑一字未动。 */
(function () {
  'use strict'
  var token = new URLSearchParams(window.__demoLocation.search).get('t') || ''
  var $ = function (id) { return document.getElementById(id) }
  // 所有动态文本一律经 esc() 进入 innerHTML（服务端数据含学生/教师自由文本，防注入）
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    })
  }
  var fdate = function (ts) {
    if (!ts) return ''
    var d = new Date(ts)
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'
  }
  var showState = function (icon, text) {
    $('state').innerHTML = '<div class="big">' + icon + '</div>' + esc(text)
    $('state').style.display = 'block'
    $('main').style.display = 'none'
  }

  var SUB_STATE = { draft: ['进行中', 'amber'], submitted: ['已提交', ''], returned: ['老师已反馈', 'green'], resubmitted: ['修改后再提交', 'green'] }
  var ART_STATE = { submitted: ['已提交', ''], approved: ['老师已通过', 'green'], featured: ['班级精选 ★', 'green'], draft: ['草稿', 'amber'] }
  var KIND = { text: '文字', image: '图片', mixed: '图文', model_card: '模型卡' }

  function render (d) {
    $('stu-title').textContent = d.student.name + ' 的学习成果'
    $('stu-sub').textContent = (d.student.className ? d.student.className + ' · ' : '') + '生成于 ' + fdate(d.generatedAt)

    /* ── 1) 项目/作业：阶段、提交时间、老师反馈原文 ── */
    var ah = ''
    ;(d.assignments || []).forEach(function (a) {
      var st = SUB_STATE[a.state] || [a.state, '']
      ah += '<div class="card">'
      ah += '<h3>' + (a.type === 'pbl_stage' ? '<span class="tag">项目·阶段' + esc(a.stageNo) + '</span>' : '') + esc(a.title) + '</h3>'
      ah += '<div class="meta"><span class="tag ' + st[1] + '">' + esc(st[0]) + '</span>'
      if (a.submittedAt) ah += '提交于 ' + fdate(a.submittedAt)
      if (a.versionCount > 1) ah += ' · 第 ' + esc(a.versionCount) + ' 稿'
      ah += '</div>'
      ;(a.feedback || []).forEach(function (f) {
        ah += '<div class="fb"><div class="who">老师的反馈 · ' + fdate(f.createdAt) + '</div>' + esc(f.body) + '</div>'
      })
      ah += '</div>'
    })
    $('sec-assignments').innerHTML = ah || '<div class="empty">还没有作业记录</div>'

    /* ── 2) 作品：版本轨迹 + 附件图片内嵌（经 share uploads 归属校验） ── */
    var wh = ''
    ;(d.artifacts || []).forEach(function (w) {
      var st = ART_STATE[w.state] || [w.state, '']
      wh += '<div class="card">'
      wh += '<h3>' + esc(w.title) + '</h3>'
      wh += '<div class="meta"><span class="tag ' + st[1] + '">' + esc(st[0]) + '</span>' + esc(KIND[w.kind] || w.kind) + ' · 共 ' + (w.versions || []).length + ' 个版本</div>'
      ;(w.versions || []).forEach(function (v) {
        wh += '<div class="ver"><div class="vhead">第 ' + esc(v.versionNo) + ' 稿 · ' + fdate(v.createdAt) + '</div>'
        if (v.content) wh += '<div class="content">' + esc(v.content) + '</div>'
        ;(v.attachments || []).forEach(function (id) {
          if (/^[A-Za-z0-9_-]{8,64}$/.test(String(id))) {
            wh += '<img loading="lazy" alt="作品图片" src="/api/share/view/' + encodeURIComponent(token) + '/uploads/' + encodeURIComponent(id) + '">'
          }
        })
        wh += '</div>'
      })
      wh += '</div>'
    })
    $('sec-artifacts').innerHTML = wh || '<div class="empty">还没有作品</div>'

    /* ── 3) 实验：问题 → 结果 → 反思 ── */
    var eh = ''
    ;(d.experiments || []).forEach(function (e) {
      eh += '<div class="card exp">'
      eh += '<h3>' + esc(e.name) + (e.versionNo > 1 ? ' <span class="tag">第 ' + esc(e.versionNo) + ' 次改进</span>' : '') + '</h3>'
      eh += '<div class="meta">' + fdate(e.createdAt) + '</div>'
      eh += '<div class="q"><b>想弄明白：</b>' + esc(e.question) + '</div>'
      if (e.accuracy != null) eh += '<div class="q r"><b>模型准确率：</b>' + esc(Math.round(Number(e.accuracy) * 1000) / 10) + '%</div>'
      if (e.reflection) eh += '<div class="q f"><b>实验反思：</b>' + esc(e.reflection) + '</div>'
      eh += '</div>'
    })
    $('sec-experiments').innerHTML = eh || '<div class="empty">还没有实验记录</div>'

    $('foot').textContent = '此页面由学校签发，链接 ' + fdate(d.expiresAt) + ' 过期，可由老师撤销'
    $('state').style.display = 'none'
    $('main').style.display = 'block'
  }

  if (!token) { showState('🔗', '链接不完整，请使用老师发送的完整链接打开'); return }
  fetch('/api/share/view/' + encodeURIComponent(token))
    .then(function (r) {
      if (r.status === 410) { showState('⏱', '链接已过期或被撤销，请联系老师重新获取'); return null }
      if (!r.ok) { showState('😥', '打开失败（' + r.status + '），请稍后再试'); return null }
      return r.json()
    })
    .then(function (d) { if (d) render(d) })
    .catch(function () { showState('📡', '网络不太顺畅，请稍后再试') })
})()
