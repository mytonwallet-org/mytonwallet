require 'minitest/autorun'

module UI
  def self.user_error!(message); raise message; end
  def self.error(_message); end
end

def default_platform(_name); end
def platform(_name); yield; end
def desc(_text); end
def before_all(&block); end
def after_all(&block); end
def error(&block); end
def lane(name, &block)
  $update_listing = block if name == :update_listing
  $release = block if name == :release
end
def upload_to_play_store(options)
  ($uploads ||= []) << options
  raise 'Google Api Error: refused' if $refuse_listing && options.key?(:metadata_path)
  $uploaded_listing = options
end
def gradle(_options); end
load File.expand_path('../Fastfile', __dir__)
def update_version_and_build_number; 16020; end
def signing_properties; {}; end

class AndroidStoreListingTest < Minitest::Test
  def setup
    ENV['LISTING_TARGET'] = '16020'
    ENV['STORE_LISTING_PATH'] = '/private/listing'
    ENV['LISTING_MODE'] = 'text'
    $uploaded_listing = nil
  end

  def test_text_edit_never_uploads_a_binary_or_sends_changes_for_review
    $update_listing.call
    options = $uploaded_listing
    assert_equal 16020, options.fetch(:version_code)
    assert_equal 'production', options.fetch(:track)
    assert_equal '/private/listing/metadata', options.fetch(:metadata_path)
    %i[skip_upload_apk skip_upload_aab skip_upload_changelogs skip_upload_images skip_upload_screenshots changes_not_sent_for_review].each do |key|
      assert options.fetch(key), key
    end
    refute options.fetch(:rescue_changes_not_sent_for_review)
    refute options.key?(:rollout)
    refute options.key?(:track_promote_to)
  end

  def test_release_publishes_the_bundle_before_the_listing_and_survives_a_refused_listing
    require 'tmpdir'
    ENV['ANDROID_ROLLOUT'] = '0.1'
    ENV['LISTING_FAILURE_FILE'] = File.join(Dir.mktmpdir, 'failure')
    $uploads = []
    $refuse_listing = true
    $release.call
    bundle, listing = $uploads
    assert bundle.key?(:aab)
    refute bundle.key?(:metadata_path)
    assert_equal 16020, listing.fetch(:version_code)
    assert listing.fetch(:skip_upload_aab)
    refute listing.key?(:changes_not_sent_for_review)
    assert_match(/Google Api Error: refused/, File.read(ENV['LISTING_FAILURE_FILE']))
  ensure
    $refuse_listing = false
    ENV.delete('LISTING_FAILURE_FILE')
  end

  def test_media_requires_an_explicit_selection_and_an_exact_target
    ENV['LISTING_MODE'] = 'all'
    $update_listing.call
    refute $uploaded_listing.fetch(:skip_upload_screenshots)
    refute $uploaded_listing.fetch(:skip_upload_images)
    $uploaded_listing = nil
    ENV['LISTING_TARGET'] = 'latest'
    assert_raises(RuntimeError) { $update_listing.call }
    assert_nil $uploaded_listing
  end
end
