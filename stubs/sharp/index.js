// See package.json: Glimpse never asks transformers.js to process images.
module.exports = function sharp() {
  throw new Error("Image processing is not included in Glimpse.");
};
