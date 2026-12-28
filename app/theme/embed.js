/* A page shown as a tab of the deployment window (deploy.html) marks itself with the class "in-deploy", so that its
 * style sheet can leave out what the window already shows: the HARIS name, the page title and the way back.
 * Opened by itself, on a second monitor, a tablet or a phone, the page is whole. */
(function () {
    "use strict";
    try {
        if (window.parent !== window && /(^|\/)deploy\.html$/.test(window.parent.location.pathname)) document.documentElement.classList.add("in-deploy");
    } catch (e) { /* framed by another site: not the deployment window */ }
})();
