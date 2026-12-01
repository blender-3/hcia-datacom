// static/assets/stepper.js —— 词条页「步进播放器」组件
// 用法：词条 md 里放 <div class="sp"> 内含 .sp-step（默认只显示第一个），
// 控件按钮 .sp-prev / .sp-auto / .sp-next，进度 .sp-pos
(function () {
  function init() {
    var nodes = document.querySelectorAll('.sp');
    Array.prototype.forEach.call(nodes, function (sp) {
      var steps = Array.prototype.slice.call(sp.querySelectorAll('.sp-step'));
      if (!steps.length) return;
      var i = 0;
      var timer = null;
      var pos = sp.querySelector('.sp-pos');
      var prev = sp.querySelector('.sp-prev');
      var next = sp.querySelector('.sp-next');
      var auto = sp.querySelector('.sp-auto');
      function render() {
        steps.forEach(function (s, k) { s.style.display = k === i ? '' : 'none'; });
        if (pos) pos.textContent = (i + 1) + ' / ' + steps.length;
      }
      function go(d) {
        i = (i + d + steps.length) % steps.length;
        render();
      }
      if (prev) prev.addEventListener('click', function () { go(-1); });
      if (next) next.addEventListener('click', function () { go(1); });
      if (auto) {
        auto.addEventListener('click', function () {
          if (timer) {
            clearInterval(timer);
            timer = null;
            auto.textContent = '▶ 自动播放';
          } else {
            timer = setInterval(function () { go(1); }, 1800);
            auto.textContent = '⏸ 暂停';
          }
        });
      }
      render();
    });

    // 键盘控制：页面只有一个步进器时生效（← 上一步 / → 下一步 / 空格 播放暂停）
    if (nodes.length === 1) {
      var only = nodes[0];
      document.addEventListener('keydown', function (ev) {
        var tag = (ev.target && ev.target.tagName) || '';
        if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
        if (ev.key === 'ArrowRight') {
          var n = only.querySelector('.sp-next');
          if (n) { ev.preventDefault(); n.click(); }
        } else if (ev.key === 'ArrowLeft') {
          var p = only.querySelector('.sp-prev');
          if (p) { ev.preventDefault(); p.click(); }
        } else if (ev.key === ' ') {
          var a = only.querySelector('.sp-auto');
          if (a) { ev.preventDefault(); a.click(); }
        }
      });
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
