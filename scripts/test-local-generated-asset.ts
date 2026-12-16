import assert from "node:assert/strict";
import { ext } from "../lib/guest/localStorage";
import { generatedAssetContentType, generatedAssetPathFromUrl, resolveGeneratedAssetPath } from "../lib/localGeneratedAsset";

const expected = resolveGeneratedAssetPath("images", "example.png");
assert.ok(expected?.replace(/\\/g, "/").endsWith("/public/generated/images/example.png"));
assert.equal(generatedAssetPathFromUrl("/generated/images/example.png"), expected);
assert.equal(generatedAssetPathFromUrl("/generated/images/example.png?token=x&cache=1"), expected);
assert.equal(generatedAssetPathFromUrl("https://example.test/generated/images/example.png?token=x"), expected);
assert.equal(resolveGeneratedAssetPath("..", "secret.png"), null);
assert.equal(resolveGeneratedAssetPath("images", "../secret.png"), null);
assert.equal(generatedAssetPathFromUrl("/generated/images/%2e%2e%2fsecret.png"), null);
assert.equal(generatedAssetPathFromUrl("/api/settings"), null);
assert.equal(generatedAssetContentType("result.PNG"), "image/png");
assert.equal(generatedAssetContentType("clip.mp4"), "video/mp4");
assert.equal(generatedAssetContentType("unknown.bin"), "application/octet-stream");

// Uploaded audio must keep an audio extension (it used to fall through to .jpg)
// and be served back with an audio content type.
assert.equal(ext("audio/mpeg"), "mp3");
assert.equal(ext("audio/wav"), "wav");
assert.equal(ext("audio/ogg"), "ogg");
assert.equal(ext("audio/mp4"), "m4a");
assert.equal(ext("audio/x-m4a"), "m4a");
assert.equal(ext("image/png"), "png");
assert.equal(ext("video/mp4"), "mp4");
assert.equal(generatedAssetContentType("voice.mp3"), "audio/mpeg");
assert.equal(generatedAssetContentType("voice.WAV"), "audio/wav");
assert.equal(generatedAssetContentType("voice.m4a"), "audio/mp4");
assert.equal(generatedAssetContentType("voice.ogg"), "audio/ogg");

console.log("local generated asset tests passed");
