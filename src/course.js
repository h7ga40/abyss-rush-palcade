export const voyageSpeed = 18;
export const flightLevel = 1.6;
export const regionNames = ["shallows", "canyon", "abyss"];

export const routeNames = [
  "shallows-entry-blockout", "shallows-demo-blockout", "shallows-performance-blockout",
  "shallows-scenic-blockout", "shallows-reprise-blockout", "shallows-canyon-threshold",
  "canyon-entry-blockout", "canyon-demo-blockout", "canyon-play-blockout",
  "canyon-manta-blockout", "canyon-reprise-blockout", "canyon-deep-threshold",
  "deep-entry-blockout", "deep-demo-blockout", "deep-play-blockout",
  "deep-whale-blockout", "deep-reprise-blockout", "deep-return-blockout"
];

export function assembleCourse(routes) {
  const points = [];
  for (const route of routes) {
    const start = route.points[0];
    const prior = points.at(-1);
    if (prior && (prior.distanceM !== start.distanceM ||
        Math.hypot(...prior.position.map((value, index) => value - start.position[index])) > 0.001)) {
      throw new Error("Mismatched route boundary at " + start.distanceM);
    }
    points.push(...route.points.slice(prior ? 1 : 0));
  }
  const length = points.at(-1).distanceM;
  if (points.length !== length + 1 || points.some((point, index) => point.distanceM !== index)) {
    throw new Error("Route points must be spaced one metre apart.");
  }

  const regions = [0, ...routes.flatMap(route => route.stageBoundary ? [route.stageBoundary.distanceM] : [])];
  const whale = routes[15];
  const callFrame = whale.scenery.call.startFrame;
  const whaleCallTime = whale.scenery.markers[0].distanceM / voyageSpeed +
    (callFrame - whale.scenery.markers[0].previewFrame) / whale.preview.fps;

  function makeTarget(note, region, distance = note.distanceM) {
    const x = -note.leftOffsetM;
    const y = note.upOffsetM === undefined ? note.heightM : flightLevel + note.upOffsetM;
    const size = region === 0 ? 1.2 : 1;
    let position = note.position;
    if (distance !== note.distanceM) {
      // The shallow-water example has no score JSON; its three notes repeat 48 m later.
      const [cx, cy, cz] = points[distance].position;
      const [nx, , nz] = points[distance + 1].position;
      const span = Math.hypot(nx - cx, nz - cz);
      position = [cx - x * (nz - cz) / span, cy + y - flightLevel, cz + x * (nx - cx) / span];
    }
    return { x, y, position, region, z: distance, time: distance / voyageSpeed, pitch: note.midi,
      hitRadiusX: 1.48 * size, hitRadiusY: 0.95 * size, revealDistance: region === 0 ? 86 : 65 };
  }

  function buildChart() {
    const notes = [];
    const demonstrations = regions.map((distance, region) => {
      const [, demo, first, , reprise] = routes.slice(region * 6, region * 6 + 6);
      notes.push(...first.score.notes.map(note => makeTarget(note, region)),
        ...reprise.score.notes.map(note => makeTarget(note, region)));
      const example = demo.score?.notes ?? first.score.notes.slice(0, 3);
      const start = demo.points[0].distanceM;
      const end = first.points[0].distanceM;
      return {
        region,
        start: start / voyageSpeed,
        end: end / voyageSpeed - 1,
        notes: example.map(note => makeTarget(note, region, note.distanceM - (region === 0 ? 48 : 0)))
      };
    });
    return { notes, demonstrations };
  }

  return { points, length, regions, whaleCallTime, buildChart };
}
