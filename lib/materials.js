// ===== Материалы и справочник общих констант =====

// Фабрика материалов: чтобы не повторять одинаковые наборы свойств
function makeMat(color, opts) {
  return new THREE.MeshStandardMaterial(Object.assign({ color: color, roughness: 0.6 }, opts || {}));
}

const MATS = {
  body:   makeMat(0xf2f2f2, { side: THREE.DoubleSide }),
  metal:  makeMat(0x9a9a9a, { metalness: 0.4, roughness: 0.5 }),
  dark:   makeMat(0x222831, { roughness: 0.7 }),
  skirt:  makeMat(0x1e5fa8),
  stripe: makeMat(0xcc0a1e)
};
