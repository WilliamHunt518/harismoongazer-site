/* The way back to the main menu from a page of its own: the hare at the left of the page's top bar becomes a link to
 * the menu (index.html), with "Menu" beside it. Not inside another page (a tab of deployment mode, a frame). */
(function () {
    "use strict";
    if (window !== window.top) return;
    function add() {
        var hare = document.querySelector("header img[src$='hare.svg']");
        if (!hare || hare.closest("a")) return;
        var a = document.createElement("a");
        a.href = "./";
        a.className = "mg-home";
        a.title = "HARIS main menu";
        a.setAttribute("aria-label", "HARIS main menu");
        hare.parentNode.insertBefore(a, hare);
        a.appendChild(hare);
        var t = document.createElement("span");
        t.textContent = "Menu";
        a.appendChild(t);
        var css = document.createElement("style");
        css.textContent = ".mg-home{display:inline-flex;flex-direction:column;align-items:center;gap:0;text-decoration:none;color:inherit;line-height:1}" +
            ".mg-home span{font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.75;margin-top:1px}" +
            ".mg-home:hover span{opacity:1;text-decoration:underline}";
        document.head.appendChild(css);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add();
})();
