/* Some in-app browsers (X on iPhone) open every video fullscreen, so closing one just made the page open it again.
   There, show the still pictures. Nothing here has fullscreen controls, so any video going fullscreen was forced. */
const films = { off: /Twitter for iP/.test(navigator.userAgent) };
document.addEventListener('webkitbeginfullscreen', e => { films.off = true; e.target.pause(); e.target.webkitExitFullscreen(); }, true);
