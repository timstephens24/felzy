# Generate the independent XCTest project alongside Remote.m.
require 'xcodeproj'
abort 'The remote harness targets tvOS only' unless ARGV.empty?
project = Xcodeproj::Project.new('Remote.xcodeproj')
target = project.new_target(:ui_test_bundle, 'FelzyRemote', :tvos, '15.1')
target.source_build_phase.add_file_reference(project.main_group.new_file('Remote.m'))
target.build_configurations.each do |config|
  config.build_settings.merge!(
    'TARGETED_DEVICE_FAMILY' => '3',
    'SDKROOT' => 'appletvos',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.timstephens24.felzy.remotetest',
    'PRODUCT_NAME' => 'FelzyRemote',
    'CODE_SIGN_STYLE' => 'Automatic',
    'CLANG_ENABLE_OBJC_ARC' => 'YES'
  )
  config.build_settings['DEVELOPMENT_TEAM'] = ENV['TV_TEAM'] if ENV['TV_TEAM']
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(target)
scheme.add_test_target(target)
scheme.save_as(project.path, 'FelzyRemote', true)
