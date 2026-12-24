require 'minitest/autorun'
require_relative 'testflight-internal'

class TestFlightInternalTest < Minitest::Test
  def setup
    @patched = []
    @baseline_exemption = false
    # Two versions share build number 1.1, the older one listed first.
    @builds = {'0.9.2' => build('old', false), '2026.1223.0' => build('new', nil)}
    @client = lambda do |method, path, payload, query|
      if method == 'patch'
        @patched << path
        @builds.each_value { |b| b[:attributes][:usesNonExemptEncryption] = false if path == "/v1/builds/#{b[:id]}" }
        next {}
      end
      data = case path
      when '/v1/betaGroups'
        [{id: 'team', attributes: {name: 'Zalify Team', isInternalGroup: true, hasAccessToAllBuilds: true}}]
      when '/v1/builds'
        if query['filter[version]'] == '0.6.4'
          [{id: 'baseline', attributes: {version: '0.6.4', usesNonExemptEncryption: @baseline_exemption}}]
        else
          wanted = query['filter[preReleaseVersion.version]']
          wanted ? @builds.values_at(wanted).compact : @builds.values
        end
      when '/v1/builds/baseline/appEncryptionDeclaration'
        nil
      when %r{\A/v1/builds/(\w+)/buildBetaDetail\z}
        found = @builds.values.find { |b| b[:id] == $1 }
        ready = found[:attributes][:usesNonExemptEncryption] == false
        {attributes: {internalBuildState: ready ? 'IN_BETA_TESTING' : 'MISSING_EXPORT_COMPLIANCE', externalBuildState: 'READY_FOR_BETA_SUBMISSION'}}
      else
        raise "Unexpected request #{path}"
      end
      JSON.parse(JSON.generate(data: data))
    end
  end

  def build(id, exemption)
    {id: id, attributes: {processingState: 'VALID', usesNonExemptEncryption: exemption}}
  end

  def run_script(number = '1.1', version: nil)
    capture_io { TestFlightInternal.new(@client, number, version: version, wait: ->(_) {}).run }
  end

  def test_updates_the_build_of_the_given_version
    run_script(version: '2026.1223.0')
    assert_equal ['/v1/builds/new'], @patched
  end

  def test_refuses_an_ambiguous_build_number
    error = assert_raises(RuntimeError) { run_script }
    assert_match(/2 uploaded builds are numbered 1.1/, error.message)
    assert_empty @patched
  end

  def test_a_unique_build_number_needs_no_version
    @builds.delete('0.9.2')
    run_script(version: '')
    assert_equal ['/v1/builds/new'], @patched
  end

  def test_waits_instead_of_taking_another_versions_build
    @builds.delete('2026.1223.0')
    error = assert_raises(RuntimeError) { run_script(version: '2026.1223.0') }
    assert_match(/processing still pending/, error.message)
    assert_empty @patched
  end

  def test_never_guesses_the_encryption_answer
    @baseline_exemption = nil
    assert_raises(RuntimeError) { run_script(version: '2026.1223.0') }
    assert_empty @patched
  end

  def test_rejects_malformed_input
    assert_raises(RuntimeError) { run_script('latest') }
    assert_raises(RuntimeError) { run_script(version: 'v1') }
  end
end
