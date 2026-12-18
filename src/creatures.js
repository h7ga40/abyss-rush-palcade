import * as THREE from "three";
import { voyageSpeed } from "./course.js";

// Each encounter sits in an entry segment, before its region's first demo cue.
// Offsets are relative to the course, with positive values to starboard.
export const creaturePlacements = [
  { name: "nudibranch", route: 0, at: 78, side: -6.3, reach: 2.0, scale: 1.45, yaw: Math.PI / 2, ground: true },
  { name: "crab", route: 0, at: 154, side: 7.4, reach: 3.6, scale: 2.5, yaw: Math.PI, ground: true },
  { name: "octopus", route: 6, at: 1233, side: -6.7, reach: 2.2, scale: 2.0, yaw: Math.PI / 2, ground: true },
  { name: "squid", route: 6, at: 1309, side: 11.2, reach: 7.8, scale: 1.65, yaw: -Math.PI / 2, height: 3.0, bob: 0.8 },
  { name: "dumbo-octopus", route: 12, at: 2429, side: -8.4, reach: 4.7, scale: 2.25, yaw: Math.PI * 0.75, height: 0.5, bob: 0.85 }
];

function sampleFloor(terrain, origin, offset) {
  const ray = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0), 0, 20);
  terrain.updateWorldMatrix(true, true);
  return Array.from({ length: 9 }, (_, index) => {
    ray.ray.origin.copy(origin).addScaledVector(offset, index / 8);
    ray.ray.origin.y += 0.35;
    const [floor] = ray.intersectObject(terrain);
    return (floor?.point.y ?? origin.y - 1.6) + 0.07;
  });
}

export function mountCreatures(world, terrain, models, pose) {
  const encounters = creaturePlacements.map((placement, index) => {
    const { scene, animations } = models[index];
    const { point, right, heading } = pose(placement.at);
    const origin = point.addScaledVector(right, placement.side);
    const offset = right.multiplyScalar(-Math.sign(placement.side) * placement.reach);
    const pivot = new THREE.Group();
    pivot.name = placement.name;
    pivot.visible = false;
    pivot.scale.setScalar(placement.scale);
    pivot.add(scene);
    world.add(pivot);
    const floor = placement.ground ? sampleFloor(terrain[placement.route].scene, origin, offset) : null;
    const mixer = new THREE.AnimationMixer(scene);
    const clip = animations[0];
    const action = mixer.clipAction(clip).play();
    action.paused = true;

    return distance => {
      const ahead = placement.at - distance;
      pivot.visible = ahead < 67 && ahead > -12;
      if (!pivot.visible) return;

      const time = (67 - ahead) / voyageSpeed;
      const { smoothstep, lerp } = THREE.MathUtils;
      // Lean out as the sub approaches, then ease back toward the edge.
      const approach = smoothstep(ahead, 1, 23) * (1 - smoothstep(ahead, 25, 58));
      pivot.position.copy(origin).addScaledVector(offset, approach);
      if (floor) {
        const sample = approach * 8;
        const start = Math.min(7, Math.floor(sample));
        pivot.position.y = lerp(floor[start], floor[start + 1], sample - start);
      } else {
        pivot.position.y += placement.height + placement.bob * Math.sin(time * 2.2);
      }
      pivot.rotation.y = heading + placement.yaw + Math.sin(time * 1.65) * 0.18;
      action.time = time % clip.duration;
      mixer.update(0);
    };
  });

  return distance => {
    for (const draw of encounters) draw(distance);
  };
}
