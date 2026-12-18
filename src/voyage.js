import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { assembleCourse, flightLevel, routeNames } from "./course.js";
import { mountScenery } from "./scenery.js";
import { creaturePlacements, mountCreatures } from "./creatures.js";

const url = (folder, name) => new URL("../assets/" + folder + "/" + name, import.meta.url).href;
const lookAhead = 185;
const waterColors = [0x277788, 0x195369, 0x132855];
const guideColors = [0x8ae8db, 0x91dcff, 0xb5c4ff];

async function fetchRoute(name) {
  const response = await fetch(url("routes", name + ".json"));
  if (!response.ok) throw new Error("Could not load route: " + name);
  return response.json();
}

export async function loadVoyage(canvas, onProgress) {
  const loader = new GLTFLoader();
  const props = ["submersible", "light-shallows-jellyfish", "twilight-canyon-jellyfish",
    "indigo-deep-jellyfish", "shallows-scenic-blockout-event", "manta-ray", "whale", "deep-return-horizon"];
  const total = routeNames.length * 2 + props.length + creaturePlacements.length;
  let loaded = 0;
  const track = async resource => {
    const result = await resource;
    onProgress(++loaded, total);
    return result;
  };
  onProgress(0, total);
  const load = name => track(loader.loadAsync(url("models", name + ".glb")));
  const [routes, terrain, [sub, shallowJelly, canyonJelly, deepJelly, ink, manta, whale, horizon], creatures] = await Promise.all([
    Promise.all(routeNames.map(name => track(fetchRoute(name)))),
    Promise.all(routeNames.map(load)),
    Promise.all(props.map(load)),
    Promise.all(creaturePlacements.map(({ name }) => load(name)))
  ]);
  const course = assembleCourse(routes);
  const { length, regions } = course;
  const points = course.points.map(({ position }) => new THREE.Vector3(...position));

  function pose(distance) {
    const index = Math.min(length - 1, Math.max(0, Math.floor(distance)));
    const point = points[index].clone().lerp(points[index + 1], distance - index);
    const forward = points[index + 1].clone().sub(points[index]).normalize();
    const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();
    return { point, forward, right, heading: Math.atan2(forward.x, forward.z) };
  }

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const world = new THREE.Scene();
  world.background = new THREE.Color(waterColors[0]);
  world.fog = new THREE.FogExp2(waterColors[0], 0.015);
  const ambient = new THREE.HemisphereLight(0xd4ffff, 0x4a5750, 1.85);
  const sun = new THREE.DirectionalLight(0xfff3d5, 2.1);
  sun.position.set(-30, 70, -30);
  world.add(ambient, sun);

  const camera = new THREE.PerspectiveCamera(59, 1, 0.08, 230);
  const hull = sub.scene;
  const bow = new THREE.Box3().setFromObject(hull).max.z;
  const ghost = clone(hull);
  const ghostMaterials = [];
  ghost.traverse(part => {
    if (!part.isMesh) return;
    const makeGhost = material => {
      const copy = material.clone();
      copy.color?.setHex(0x81f4ed);
      copy.transparent = true;
      copy.depthWrite = false;
      ghostMaterials.push(copy);
      return copy;
    };
    part.material = Array.isArray(part.material) ? part.material.map(makeGhost) : makeGhost(part.material);
  });
  world.add(...terrain.map(model => model.scene), horizon.scene, hull, ghost);
  const drawScenery = mountScenery(world, routes, { ink, manta, whale });
  const drawCreatures = mountCreatures(world, terrain, creatures, pose);

  const guideMaterial = new THREE.MeshBasicMaterial({ color: guideColors[0], transparent: true,
    opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  const guidePositions = [];
  const guideIndices = [];
  for (let distance = 0; distance <= length; distance++) {
    const { point, right } = pose(distance);
    point.y -= 0.95;
    const width = 0.09 + 0.06 * (1 + Math.sin(distance * 0.12));
    guidePositions.push(...point.clone().addScaledVector(right, -width).toArray(),
      ...point.clone().addScaledVector(right, width).toArray());
    const i = distance * 2;
    if (i >= 2) guideIndices.push(i - 2, i - 1, i, i, i - 1, i + 1);
  }
  const strip = new THREE.BufferGeometry();
  strip.setAttribute("position", new THREE.Float32BufferAttribute(guidePositions, 3));
  strip.setIndex(guideIndices);
  world.add(new THREE.Mesh(strip, guideMaterial));

  const ring = new THREE.RingGeometry(0.92, 1, 48);
  const gold = new THREE.MeshBasicMaterial({ color: 0xffc56b, side: THREE.DoubleSide,
    transparent: true, opacity: 0.86, depthWrite: false });
  const pulseMaterial = gold.clone();
  const pulse = new THREE.Mesh(ring, pulseMaterial);
  world.add(pulse);
  const jellyModels = [shallowJelly, canyonJelly, deepJelly];

  let currentTargets, actors = [], viewportWidth, viewportHeight;
  function syncTargets(targets) {
    if (targets === currentTargets) return;
    for (const actor of actors) world.remove(actor.group);
    currentTargets = targets;
    actors = targets.map(note => {
      const group = new THREE.Group();
      const model = clone(jellyModels[note.region].scene);
      const cue = new THREE.Mesh(ring, gold);
      group.position.fromArray(note.position);
      group.add(model, cue);
      world.add(group);
      return { note, group, model, cue };
    });
  }

  function placeHull(object, state) {
    const { point, forward, right, heading } = pose(state.z);
    object.position.copy(point).addScaledVector(forward, -bow).addScaledVector(right, state.x);
    object.position.y += state.y - flightLevel;
    object.rotation.set(-Math.asin(forward.y), heading, -state.steer * 0.16, "YXZ");
  }

  const water = waterColors.map(color => new THREE.Color(color));
  const guides = guideColors.map(color => new THREE.Color(color));
  function changeWater(distance) {
    const destination = distance >= regions[2] - 55 ? 2 : 1;
    const edge = regions[destination];
    const mix = THREE.MathUtils.smoothstep(distance, edge - 48, edge + 32);
    world.background.lerpColors(water[destination - 1], water[destination], mix);
    world.fog.color.copy(world.background);
    guideMaterial.color.lerpColors(guides[destination - 1], guides[destination], mix);
    const depth = destination - 1 + mix;
    world.fog.density = 0.015 + depth * 0.0015;
    ambient.intensity = 1.85 - depth * 0.24;
    sun.intensity = 2.1 - depth * 0.63;
    sun.color.setHex(0xfff3d5).lerp(water[2], depth * 0.22);
    ambient.color.setHex(0xd4ffff).lerp(water[2], depth * 0.12);
  }

  return {
    ...course,
    render(game, targets, ghostState) {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      if (width !== viewportWidth || height !== viewportHeight) {
        viewportWidth = width;
        viewportHeight = height;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      syncTargets(targets);
      for (const [index, { scene }] of terrain.entries()) {
        const { points: section } = routes[index];
        scene.visible = section[0].distanceM < game.z + lookAhead && section.at(-1).distanceM > game.z - 30;
      }
      horizon.scene.visible = length < game.z + lookAhead;
      changeWater(game.z);
      placeHull(hull, game);
      const { point, forward, right } = pose(game.z);
      camera.position.copy(point).addScaledVector(forward, -8.5 - bow).addScaledVector(right, game.x * 0.7);
      camera.position.y += 3.9 + (game.y - flightLevel) * 0.72;
      const aim = pose(game.z + 26).point.addScaledVector(right, game.x * 0.5);
      aim.y += 0.65 + drawScenery(game.z, game.chartTime);
      drawCreatures(game.z);
      camera.lookAt(aim);
      ghost.visible = Boolean(ghostState);
      if (ghostState) {
        placeHull(ghost, ghostState);
        ghost.position.y += 0.28;
        for (const material of ghostMaterials) material.opacity = 0.52 * ghostState.opacity;
      }

      let hasTarget = false;
      for (const { note, group, model, cue } of actors) {
        const ahead = note.z - game.z;
        group.visible = !note.judged && ahead > -2 && ahead < note.revealDistance;
        if (!group.visible) continue;
        hasTarget = true;
        model.scale.setScalar(1.05 + 0.06 * Math.sin(game.chartTime * 3));
        cue.quaternion.copy(camera.quaternion);
        cue.scale.setScalar(1.45 + Math.min(2.4, Math.max(0, ahead) / 15));
      }
      guideMaterial.opacity = game.z >= length ? 0 : hasTarget ? 0.20 : 0.55;
      const age = game.hit ? (game.chartTime - game.hit.time) / 0.48 : 1;
      pulse.visible = age < 1;
      if (pulse.visible) {
        pulse.position.fromArray(game.hit.target.position);
        pulse.quaternion.copy(camera.quaternion);
        pulse.scale.setScalar(1 + age * 3);
        pulseMaterial.opacity = 1 - age;
      }
      renderer.render(world, camera);
    }
  };
}
