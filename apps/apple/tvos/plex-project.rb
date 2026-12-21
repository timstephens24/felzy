require 'xcodeproj'
if ENV.key?('FELZY_BETA_VERSION')
  beta = ENV.fetch('FELZY_BETA_VERSION')
  abort 'Invalid beta version' unless beta.match?(/\A1[.]0[.]0-beta[.][1-9][0-9]*(?:[.][1-9][0-9]*)?\z/)
  plist = 'ios/FelzyPortable/Info.plist'
  info = Xcodeproj::Plist.read_from_path(plist)
  info['FelzyBetaVersion'] = beta
  info['CFBundleDisplayName'] = 'Felzy Beta'
  Xcodeproj::Plist.write_to_path(info, plist)
else
  plist = 'ios/FelzyPortable/Info.plist'
  info = Xcodeproj::Plist.read_from_path(plist)
  if info.delete('FelzyBetaVersion')
    info['CFBundleDisplayName'] = 'Felzy Beta'
    Xcodeproj::Plist.write_to_path(info, plist)
  end
end
project = Xcodeproj::Project.open('ios/FelzyPortable.xcodeproj')
target = project.targets.find { |item| item.name == 'FelzyPortable' }
['../generated/openwatchparty-license.txt', '../react-license.txt'].each do |notice|
  license = project.files.find { |file| file.path == notice } || project.main_group.new_file(notice)
  target.resources_build_phase.add_file_reference(license, true)
end
system('python3', 'prepare-mpv.py') or abort 'Missing MPVKit package'
ref = project.root_object.package_references.find { |r| r.respond_to?(:relative_path) && r.relative_path == '../MPVKit' }
unless ref
  ref = project.new(Xcodeproj::Project::Object::XCLocalSwiftPackageReference)
  ref.relative_path = '../MPVKit'
  project.root_object.package_references << ref
end
unless target.package_product_dependencies.any? { |d| d.product_name == 'MPVKit' }
  product = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
  product.product_name = 'MPVKit'
  target.package_product_dependencies << product
  link = project.new(Xcodeproj::Project::Object::PBXBuildFile)
  link.product_ref = product
  target.frameworks_build_phase.files << link
end
%w[Plex.swift Library.swift PlexModule.m MpvSurface.swift].each do |name|
  path = "FelzyPortable/#{name}"
  ref = project.files.find { |file| file.path == path } || project.main_group.new_file(path)
  target.add_file_references([ref]) unless target.source_build_phase.files_references.include?(ref)
end
target.build_configurations.each do |config|
  config.build_settings['MARKETING_VERSION'] = '1.0.0'
  config.build_settings['CURRENT_PROJECT_VERSION'] = ENV.fetch('FELZY_TV_BUILD', '111')
end
project.save
