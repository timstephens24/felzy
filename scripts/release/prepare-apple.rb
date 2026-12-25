# Update the disposable CocoaPods host used by both build and archive.
require 'xcodeproj'

project = Xcodeproj::Project.open('ios/FelzyPortable.xcodeproj')
host = project.targets.find { |item| item.name == 'FelzyPortable' } or abort 'Missing app target'
notice = '../react-license.txt'
license = project.files.find { |file| file.path == notice } || project.main_group.new_file(notice)
host.resources_build_phase.add_file_reference(license, true)

# Keep the static player framework out of the extension and CocoaPods targets.
host.build_configurations.each do |config|
  settings = config.build_settings
  paths = settings['FRAMEWORK_SEARCH_PATHS'] ||= ['$(inherited)']
  paths << '"$(FELZY_KIT_DIR)"' unless paths.include?('"$(FELZY_KIT_DIR)"')
  flags = settings['OTHER_LDFLAGS'] ||= ['$(inherited)']
  flags.concat(['-framework', 'FelzyKit', '-lsqlite3']) unless flags.include?('FelzyKit')
end

if ARGV.fetch(0) == 'appletvos'
  name = 'FelzyTopShelf'
  identifier = 'com.timstephens24.felzy.tvoslab.TopShelfExtension'
  entitlements = "#{name}/Shared.entitlements"
  host.build_configurations.each do |config|
    current = config.build_settings['CODE_SIGN_ENTITLEMENTS']
    abort 'Check existing host entitlements before adding Top Shelf' if current && current != entitlements
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = entitlements
  end

  target = project.targets.find { |item| item.name == name }
  if target
    abort 'Unexpected Top Shelf target' unless target.symbol_type == :app_extension &&
      target.build_configurations.all? { |c| c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] == identifier }
  else
    target = project.new_target(:app_extension, name, :tvos, '15.1')
    # xcodeproj defaults to a specific SDK version, which may not be installed.
    target.frameworks_build_phase.files_references.each do |framework|
      next unless framework.name == 'Foundation.framework'
      framework.source_tree = 'SDKROOT'
      framework.path = 'System/Library/Frameworks/Foundation.framework'
    end
  end
  target.build_configurations.each do |config|
    config.build_settings.merge!(
      'APPLICATION_EXTENSION_API_ONLY' => 'YES',
      'CODE_SIGN_ENTITLEMENTS' => entitlements,
      'GENERATE_INFOPLIST_FILE' => 'YES',
      'INFOPLIST_FILE' => "#{name}/Info.plist",
      'INFOPLIST_KEY_CFBundleDisplayName' => 'Felzy Top Shelf',
      'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks'],
      'PRODUCT_BUNDLE_IDENTIFIER' => identifier,
      'PRODUCT_NAME' => name,
      'SKIP_INSTALL' => 'YES',
      'SWIFT_VERSION' => '5.0',
      'TARGETED_DEVICE_FAMILY' => '3'
    )
  end
  group = project.main_group[name] || project.main_group.new_group(name, name)
  %w[TopShelfContent.swift TopShelfProvider.swift PrivacyInfo.xcprivacy].each do |file|
    reference = group.files.find { |item| item.path == file } || group.new_file(file)
    phase = file.end_with?('.swift') ? target.source_build_phase : target.resources_build_phase
    phase.add_file_reference(reference, true)
  end
  host.add_dependency(target) unless host.dependencies.any? { |dependency| dependency.target == target }
  embed = host.copy_files_build_phases.find { |phase| phase.dst_subfolder_spec == '13' }
  embed ||= host.new_copy_files_build_phase('Embed App Extensions')
  embed.dst_subfolder_spec = '13'
  unless embed.files_references.include?(target.product_reference)
    file = embed.add_file_reference(target.product_reference)
    file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
  end
end

project.save
