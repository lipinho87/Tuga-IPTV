// Os ecrãs estão desenhados a 1920x1080; há TVs Hisense que abrem as apps a 1280x720.
(() => {
  const fit = () => {
    const scale = window.innerWidth / 1920;
    document.documentElement.style.zoom = scale === 1 ? '' : String(scale);
  };
  window.addEventListener('resize', fit);
  fit();
})();
