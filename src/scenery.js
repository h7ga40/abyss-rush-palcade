import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { voyageSpeed } from "./course.js";

function poseAt(samples, distance) {
  let i = 1;
  while (i < samples.length - 1 && samples[i].distanceM < distance) i++;
  const a = samples[i - 1];
  const b = samples[i];
  const t = THREE.MathUtils.clamp((distance - a.distanceM) / (b.distanceM - a.distanceM), 0, 1);
  return { a, b, t };
}

function swimmer(world, model, animation, path, phase, initialDistance) {
  const root = clone(model.scene);
  root.scale.setScalar(path.scale);
  root.visible = false;
  world.add(root);
  const samples = path.samples.map(sample => ({
    ...sample,
    distanceM: sample.distanceM ?? initialDistance + (sample.previewFrame - path.samples[0].previewFrame) * voyageSpeed / 24,
    point: new THREE.Vector3(...sample.position)
  }));
  const mixer = new THREE.AnimationMixer(root);
  const clip = THREE.AnimationClip.findByName(model.animations, animation);
  if (!clip) throw new Error("Missing animation: " + animation);
  const action = mixer.clipAction(clip).play();
  action.paused = true;
  const fadingMaterials = [];
  if (samples[0].opacity !== undefined) {
    const fadeMaterial = material => {
      const copy = material.clone();
      copy.transparent = true;
      copy.depthWrite = false;
      copy.fog = false;
      copy.emissive?.setHex(0x215574);
      copy.emissiveIntensity = 0.24;
      fadingMaterials.push(copy);
      return copy;
    };
    root.traverse(part => {
      if (part.isMesh) part.material = Array.isArray(part.material) ? part.material.map(fadeMaterial) : fadeMaterial(part.material);
    });
  }
  const direction = new THREE.Vector3();
  const bDirection = new THREE.Vector3();

  return distance => {
    root.visible = distance >= samples[0].distanceM && distance <= samples.at(-1).distanceM;
    if (!root.visible) return;
    const { a, b, t } = poseAt(samples, distance);
    root.position.lerpVectors(a.point, b.point, t);
    if (fadingMaterials.length) {
      const opacity = THREE.MathUtils.lerp(a.opacity, b.opacity, t);
      root.visible = opacity > 0;
      for (const material of fadingMaterials) material.opacity = opacity;
    }
    if (a.direction) {
      direction.fromArray(a.direction).lerp(bDirection.fromArray(b.direction), t).normalize();
    } else direction.subVectors(b.point, a.point).normalize();
    const roll = THREE.MathUtils.lerp(a.rollRad, b.rollRad, t);
    root.rotation.set(-Math.asin(direction.y), Math.atan2(direction.x, direction.z), roll, "YXZ");
    action.time = ((distance - samples[0].distanceM) / voyageSpeed + phase) % clip.duration;
    mixer.update(0);
  };
}

function ventEffects(world, vents) {
  const positions = new Float32Array(vents.length * 7 * 3);
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", attribute);
  const surface = document.createElement("canvas");
  surface.width = surface.height = 32;
  const context = surface.getContext("2d");
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, "#deffff");
  gradient.addColorStop(1, "#deffff00");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  const particles = new THREE.Points(geometry, new THREE.PointsMaterial({
    map: new THREE.CanvasTexture(surface), color: 0xacecf5, size: 0.85,
    transparent: true, opacity: 0.52, depthWrite: false
  }));
  particles.frustumCulled = false;
  world.add(particles);

  return (distance, time) => {
    let count = 0;
    for (const vent of vents) {
      if (vent.distanceM < distance - 12 || vent.distanceM > distance + 125) continue;
      const [x, y, z] = vent.position;
      for (let i = 0; i < 7; i++) {
        const rise = (time * 0.26 + i / 7 + vent.distanceM * 0.086) % 1;
        const offset = 3 * count++;
        positions[offset] = x + Math.sin(i * 2 + time) * rise * 1.6;
        positions[offset + 1] = y + vent.scale * 1.4 + rise * 7;
        positions[offset + 2] = z + Math.cos(i * 3 + time) * rise * 1.6;
      }
    }
    geometry.setDrawRange(0, count);
    attribute.needsUpdate = true;
    particles.visible = count > 0;
  };
}

export function mountScenery(world, routes, { ink, manta, whale }) {
  const inkRoute = routes.find(r => r.scenicEvent);
  const inkStart = inkRoute.points[0].distanceM;
  const inkClip = ink.animations[0];
  if (!inkClip) throw new Error("The octopus model is missing its animation.");
  const inkMixer = new THREE.AnimationMixer(ink.scene);
  const inkAction = inkMixer.clipAction(inkClip).play();
  inkAction.setLoop(THREE.LoopOnce, 1);
  inkAction.paused = true;
  world.add(ink.scene);

  const mantaTrack = routes.find(r => r.scenery?.school).scenery;
  const [mantaStart, mantaEnd] = mantaTrack.eventRangeM;
  const school = mantaTrack.school.map(path =>
    swimmer(world, manta, mantaTrack.animation, path, path.phaseFrames / 24, mantaStart));
  const whaleTrack = routes.find(r => r.scenery?.whale).scenery;
  const [whaleStart, whaleEnd] = whaleTrack.eventRangeM;
  const swimWhale = swimmer(world, whale, whaleTrack.animation, whaleTrack.whale, whaleTrack.whale.phaseFrames / 24, whaleStart);
  const vents = ventEffects(world, routes.flatMap(r => r.landmarks?.vents ?? []));
  const lift = (distance, start, end, height) => height *
    THREE.MathUtils.smoothstep(distance, start, start + 38) * (1 - THREE.MathUtils.smoothstep(distance, end - 38, end));

  return (distance, time) => {
    const inkTime = (distance - inkStart) / voyageSpeed;
    ink.scene.visible = inkTime >= 0 && inkTime < inkClip.duration;
    if (ink.scene.visible) {
      inkAction.time = inkTime;
      inkMixer.update(0);
    }
    for (const swim of school) swim(distance);
    swimWhale(distance >= whaleStart && distance <= whaleEnd ? distance : -1);
    vents(distance, time);
    return lift(distance, mantaStart, mantaEnd, 3.5) + lift(distance, whaleStart, whaleEnd, 3.35);
  };
}
