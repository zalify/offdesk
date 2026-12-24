# Enable one already-uploaded candidate for the existing internal testers.
# Never submit App Store review or enable external/public beta distribution.
#
#   ruby scripts/testflight-internal.rb BUILD_NUMBER_FILE [MARKETING_VERSION]
require_relative 'testflight-release'

class TestFlightInternal
  APP = TestFlightRelease::APP

  def initialize(client, number, version: nil, wait: method(:sleep))
    raise 'Invalid candidate build number' unless number.match?(/\A\d+(?:\.\d+){0,3}\z/)
    version = nil if version.to_s.empty?
    raise 'Invalid marketing version' unless version.nil? || version.match?(/\A\d+\.\d+\.\d+\z/)
    @client, @number, @version, @wait = client, number, version, wait
  end

  def call(method, path, payload = nil, query = {})
    @client.call(method, path, payload, query)
  end

  # Build numbers repeat across marketing versions (every release workflow starts
  # at 1.1), so the number alone can name an older build. 2026.1223.0 (1.1) stayed
  # blocked on export compliance because an older 1.1 was updated in its place.
  def find_build
    query = {'filter[app]' => APP, 'filter[version]' => @number}
    query['filter[preReleaseVersion.version]'] = @version if @version
    builds = call('get', '/v1/builds', nil, query)['data']
    raise "#{builds.length} uploaded builds are numbered #{@number}; pass the marketing version too" if builds.length > 1
    builds.first
  end

  def run
    groups = call('get', '/v1/betaGroups', nil, 'filter[app]' => APP)['data']
    group = groups.find { |g| g['attributes']['name'] == 'Zalify Team' && g['attributes']['isInternalGroup'] }
    raise 'Existing Zalify Team internal group not found' unless group

    build = nil
    30.times do
      build = find_build
      state = build && build['attributes']['processingState']
      puts "Candidate #{[@version, @number].compact.join(' ')}: #{state || 'awaiting processing'}"
      break if state == 'VALID'
      raise "Candidate processing failed: #{state}" if %w[FAILED INVALID].include?(state)
      @wait.call(30)
    end
    raise 'Apple processing still pending; rerun the internal distribution step later' unless build && build['attributes']['processingState'] == 'VALID'

    # Reuse the same app's reviewed 0.6.4 declaration. Do not invent a new export
    # classification or change the user's existing no-France choice.
    previous = call('get', '/v1/builds', nil, 'filter[app]' => APP, 'filter[version]' => '0.6.4')['data'].first
    raise 'Previous 0.6.4 build not found for encryption declaration' unless previous
    declaration = call('get', "/v1/builds/#{previous['id']}/appEncryptionDeclaration")['data']
    puts JSON.generate(previousBuild: previous['attributes']['version'], usesNonExemptEncryption: previous['attributes']['usesNonExemptEncryption'], declarationAvailable: !declaration.nil?)
    if declaration
      attrs = declaration['attributes']
      raise 'Declaration does not match existing standard-crypto/no-France configuration' unless attrs['containsThirdPartyCryptography'] && !attrs['containsProprietaryCryptography'] && !attrs['availableOnFrenchStore']
      call('patch', "/v1/builds/#{build['id']}", data: {type: 'builds', id: build['id'], relationships: {appEncryptionDeclaration: {data: {type: 'appEncryptionDeclarations', id: declaration['id']}}}})
    elsif previous['attributes']['usesNonExemptEncryption'] == false
      # ASC may store the completed questionnaire as an exemption rather than a
      # declaration resource. Reuse that explicit classification, never infer it
      # merely from a missing declaration. This assumes unchanged cryptography.
      unless build['attributes']['usesNonExemptEncryption'] == false
        call('patch', "/v1/builds/#{build['id']}", data: {type: 'builds', id: build['id'], attributes: {usesNonExemptEncryption: false}})
      end
    else
      raise 'Previous encryption classification unavailable; complete compliance in App Store Connect'
    end
    detail = nil
    12.times do
      detail = call('get', "/v1/builds/#{build['id']}/buildBetaDetail")['data']['attributes']
      puts JSON.generate(internalBuildState: detail['internalBuildState'], hasAccessToAllBuilds: group['attributes']['hasAccessToAllBuilds'])
      break if detail['internalBuildState'] == 'IN_BETA_TESTING'
      break unless group['attributes']['hasAccessToAllBuilds'] && detail['internalBuildState'] == 'READY_FOR_BETA_TESTING'
      @wait.call(5)
    end
    # Apple's public API rejects assigning builds to internal groups. Existing
    # automatic internal distribution (`hasAccessToAllBuilds: true`) transitions
    # READY_FOR_BETA_TESTING -> IN_BETA_TESTING automatically after compliance is set;
    # otherwise an administrator must add it through App Store Connect's UI.
    unless detail['internalBuildState'] == 'IN_BETA_TESTING' ||
           (group['attributes']['hasAccessToAllBuilds'] && detail['internalBuildState'] == 'READY_FOR_BETA_TESTING')
      raise 'Add this processed build to the internal group in App Store Connect'
    end
    puts JSON.generate(build: @number, internalBuildState: detail['internalBuildState'], externalBuildState: detail['externalBuildState'])
  end
end

if __FILE__ == $PROGRAM_NAME
  TestFlightInternal.new(method(:api), File.read(ARGV.fetch(0)).strip, version: ARGV[1]).run
end
