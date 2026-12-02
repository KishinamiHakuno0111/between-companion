// Keep the bootstrap readable by the stock Android 10 WebView, even when it cannot parse the app bundle.
(function () {
  if (typeof Array.prototype.findLast !== 'function' ||
      typeof window.structuredClone !== 'function' ||
      typeof crypto.randomUUID !== 'function' ||
      typeof window.AbortSignal !== 'function' || typeof AbortSignal.prototype.throwIfAborted !== 'function') {
    document.body.innerHTML = '<main class="no-character"><div><h2>请更新系统 WebView</h2>' +
      '<p>请在系统应用商店更新 Android System WebView 或 Chrome，然后重新打开「此间」。</p>' +
      '<p>角色和聊天记录仍保存在本机，可以直接更新。</p></div></main>';
    return;
  }
  var script = document.createElement('script');
  script.type = 'module';
  script.src = '/runtime.js';
  document.head.appendChild(script);
}());
