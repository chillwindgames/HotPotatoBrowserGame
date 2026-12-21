// Applies the saved colour theme before the page paints, so a light-theme
// player never sees a dark flash. Dark is the default. Loaded from our own
// origin as a classic script, so the strict CSP stays free of inline code.
(function () {
  try {
    if (localStorage.getItem("hp_theme") === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute("content", "#fff4e0");
    }
  } catch (e) {
    /* storage blocked: keep the dark default */
  }
})();
