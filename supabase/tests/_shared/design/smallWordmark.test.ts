// @vitest-environment node
import {it, expect} from "vitest";
import {wholeInks,hidesPart} from "../../../functions/_shared/design/logoTone";

it("protects a line of small white letters even when each one has under one percent of the ink", () => {
  const data = new Uint8ClampedArray(100*50*4);
  for(let y=0;y<37;y++)for(let x=0;x<95;x++)data.set([60,80,162,255],4*(y*100+x));
  const read=()=>wholeInks({width:100,height:50,data}).inks;
  data.set([255,255,255,255],4*4902);
  expect(hidesPart(read(),[255,255,255])).toBe(false);
  for(let k=0;k<7;k++) for(let y=40;y<48;y++) for(let x=10;x<12;x++)data.set([255,255,255,255],4*(y*100+x+k*10));
  expect(hidesPart(read(),[255,255,255])).toBe(true);
});
