// A layered matte painting. Refract strips of the water plate, not the UI.
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const still = document.getElementById('still');
const reducedMotion = {
  get matches() {
    return motionQuery.matches || still.checked;
  },
};
try {
  still.checked = localStorage.getItem('fleet.motion') === 'still';
} catch {}
function motionPreference() {
  document.documentElement.classList.toggle('still', reducedMotion.matches);
  still.disabled = motionQuery.matches;
  still.parentElement.title = motionQuery.matches ? 'Reduced by your device settings' : '';
  document.querySelectorAll('.fx-layer > *').forEach((node) => node.remove());
  updateSea();
}
still.onchange = () => {
  try {
    localStorage.setItem('fleet.motion', still.checked ? 'still' : 'full');
  } catch {}
  motionPreference();
};
motionQuery.addEventListener('change', motionPreference);
const sky = document.querySelector('#horizon img');
const sea = document.querySelector('#horizon canvas');
const water = sea.getContext('2d');
let seaFrame,
  lastWave = 0;
function wave(now) {
  seaFrame = requestAnimationFrame(wave);
  if (now - lastWave < 50) return;
  lastWave = now;
  const t = now / 1000;
  for (let i = 0; i < sea.height; i += 2) {
    const swing = 2 + i * 0.055;
    const phase = Math.sin(i * 0.53 - t * 2) + Math.cos(i * 0.15 + t * 1.63);
    water.drawImage(
      sky,
      20 + phase * swing,
      382 + i * 2 + Math.sin(i * 0.47 - t * 2.6) * i * 0.014,
      2520,
      4,
      0,
      i,
      sea.width,
      2,
    );
  }
  // Broken specular highlights in the sunset track.
  for (let i = 0; i < 80; i++) {
    const a = i * 11.79;
    const shimmer = Math.max(0, Math.sin(t * 2.5 + a));
    water.fillStyle = `rgba(255,230,171,${0.68 * shimmer})`;
    water.fillRect(592 + Math.sin(a) * 76 + Math.cos(t + a) * 4, i % 76, shimmer * 9, 1);
  }
}
function updateSea() {
  cancelAnimationFrame(seaFrame);
  if (!reducedMotion.matches && sky.naturalWidth && !document.hidden && sea.offsetWidth)
    seaFrame = requestAnimationFrame(wave);
}
sky.addEventListener('load', updateSea);
document.addEventListener('visibilitychange', updateSea);
new ResizeObserver(updateSea).observe(sea);
motionPreference();
