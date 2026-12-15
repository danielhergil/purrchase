// Classic script, loaded synchronously in <head>: sets the theme class before first paint (no flash). Keep in sync with src/theme.ts.
(function () {
  var t = localStorage.getItem("panel.theme") || "system";
  var d = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", d);
})();
