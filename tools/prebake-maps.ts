import { prebakeAllMaps } from '../packages/engine/src/maps/prebake.ts';

const result = prebakeAllMaps();
console.log('Prebaked all 9 unified v6 maps:');
for (const m of result.maps) {
  console.log(
    `  ${m.id.padEnd(10)} ${(m.bytes / 1024).toFixed(1).padStart(7)} KB | posts=${String(m.posts).padStart(3)} | visiblePairs=${String(m.nonZeroPairs).padStart(4)} | ${m.ms}ms`
  );
}
console.log(`Total across 9 maps: ${(result.totalBytes / 1024).toFixed(1)} KB (was 4,232 KB raw)`);
