'use strict';
(async () => {
  const pet = document.getElementById('pet'), owner = document.getElementById('owner');
  const v = await window.names.get();
  pet.value = v.petName || ''; pet.placeholder = v.fallback || ''; owner.value = v.ownerName || '';
  pet.focus(); pet.select();
  document.getElementById('f').addEventListener('submit', e => { e.preventDefault(); window.names.set({ petName: pet.value, ownerName: owner.value }); });
  document.getElementById('cancel').addEventListener('click', () => window.close());
  window.addEventListener('keydown', e => { if (e.key === 'Escape') window.close(); });
})();
