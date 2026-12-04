Pod::Spec.new do |s|
  s.name             = 'TaskBoard'
  s.version          = '1.0.0'
  s.summary          = 'The installed TaskMind board view.'
  s.author           = 'MindSuite'
  s.homepage         = 'https://seancheren.com/taskmind/'
  s.license          = { :type => 'MIT' }
  s.platforms        = { :ios => '16.4' }
  s.source           = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files     = '**/*.swift'
end
