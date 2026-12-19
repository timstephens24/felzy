const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

// Shared screens must resolve React and the native renderer from the Android
// host. The nested portable install belongs to the web and Apple toolchain.
module.exports = mergeConfig(getDefaultConfig(__dirname), {
  resolver: {blockList: /[/\\]portable[/\\]node_modules[/\\]/},
});
