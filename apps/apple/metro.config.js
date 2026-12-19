const {getDefaultConfig,mergeConfig}=require('@react-native/metro-config');

// Both Apple hosts use the iOS platform from the TV fork.
module.exports=mergeConfig(getDefaultConfig(__dirname),{
  maxWorkers:4,
  resolver:{platforms:['ios']}
});
