require 'fileutils'
require 'minitest/autorun'
require 'tmpdir'
require_relative '../store_listing'

class StoreListingTest < Minitest::Test
  Shot = Struct.new(:id, :source_file_checksum, :owner) do
    def complete?; true; end
    def delete!; owner.app_screenshots.delete(self); end
  end

  class Set
    attr_reader :app_screenshots, :uploads, :order
    def initialize
      @app_screenshots = []
      @uploads = []
    end
    def upload_screenshot(path:)
      raise 'Full screenshot set' if app_screenshots.size >= 10
      uploads << path
      shot = Shot.new("new-#{uploads.size}", Digest::MD5.file(path).hexdigest, self)
      app_screenshots << shot
      shot
    end
    def reorder_screenshots(app_screenshot_ids:); @order = app_screenshot_ids; end
  end

  def test_locked_version_stops_before_reading_or_writing_localizations
    version = Struct.new(:version_string, :app_version_state).new('2.0', 'WAITING_FOR_REVIEW')
    app = Object.new
    app.define_singleton_method(:get_edit_app_store_version) { |platform:| version }
    assert_match(/locks screenshots/, assert_raises(RuntimeError) { StoreListing.update(app, '2.0', '/unused', 'all') }.message)
    assert_match(/requested version/, assert_raises(RuntimeError) { StoreListing.update(app, '1.0', '/unused', 'text') }.message)
  end

  def test_waiting_promotional_edit_updates_only_the_exact_localization
    entry = Struct.new(:locale, :promotional_text, :changes) do
      def update(attributes:); self.changes = attributes; end
    end.new('en-US', 'old')
    version = Struct.new(:version_string, :app_version_state, :get_app_store_version_localizations).new('2.0', 'WAITING_FOR_REVIEW', [entry])
    app = Object.new
    app.define_singleton_method(:get_edit_app_store_version) { |platform:| version }
    Dir.mktmpdir do |dir|
      locale = File.join(dir, 'metadata/en-US')
      FileUtils.mkdir_p(locale)
      File.write(File.join(locale, 'promotional_text.txt'), 'new')
      File.write(File.join(locale, 'name.txt'), 'different')
      File.write(File.join(locale, 'keywords.txt'), 'é' * 51)
      StoreListing.update(app, '2.0', dir, 'promotional_text')
      assert_equal({ promotional_text: 'new' }, entry.changes)
    end
  end

  def test_localized_keywords_use_utf8_bytes_after_trimming
    Dir.mktmpdir do |dir|
      locale = File.join(dir, 'metadata/fr-FR')
      FileUtils.mkdir_p(locale)
      path = File.join(locale, 'keywords.txt')
      keywords = 'é' * 49 + ',x'
      File.write(path, "#{keywords}\r\n")
      assert_equal keywords, StoreListing.read_metadata(dir, 'text').fetch('fr-FR').fetch('keywords')
      File.write(path, "#{keywords}y\n")
      %w[all text].each do |mode|
        error = assert_raises(RuntimeError) { StoreListing.read_metadata(dir, mode) }
        assert_match(/fr-FR.*101 UTF-8 bytes/, error.message)
      end
    end
  end

  def test_imported_screenshot_folders_round_trip_to_the_exact_apple_display
    {
      'APP_IPHONE_67' => 'iphone',
      'APP_IPAD_PRO_3GEN_129' => 'ipad',
      'APP_IPHONE_65' => 'APP_IPHONE_65',
      'IMESSAGE_APP_IPAD_PRO_129' => 'IMESSAGE_APP_IPAD_PRO_129'
    }.each do |display, folder|
      assert_equal folder, StoreListing.screenshot_folder(display)
      assert_equal ['en-US', display, 2], StoreListing.parse_screenshot_path("en-US/#{folder}/02.png")
      assert_equal ['ru', display, 1], StoreListing.parse_screenshot_path("ru/01_#{display}.jpg")
    end
  end

  def test_invalid_screenshot_paths_are_rejected
    %w[en-US/phone/01.png en-US/ipad/1.png en-US/iphone/01.gif en-US/ipad/other/01.png].each do |path|
      assert_raises(RuntimeError) { StoreListing.parse_screenshot_path(path) }
    end
    assert_raises(RuntimeError) { StoreListing.screenshot_folder('../iphone') }
  end

  def test_full_set_reuses_existing_uploads_and_retries_from_remote_state
    Dir.mktmpdir do |dir|
      set = Set.new
      paths = 10.times.map do |index|
        path = File.join(dir, index.to_s)
        File.write(path, index.to_s)
        set.app_screenshots << Shot.new(index.to_s, "original-#{index}", set)
        path
      end
      origins = paths.to_h { |path| [Digest::MD5.file(path).hexdigest, "original-#{File.basename(path)}"] }
      StoreListing.sync_set(set, paths, origins)
      assert_empty set.uploads
      assert_nil set.order
      File.write(paths[3], 'replacement')
      paths[1], paths[2] = paths[2], paths[1]
      StoreListing.sync_set(set, paths, origins)
      assert_equal [paths[3]], set.uploads
      assert_equal %w[0 2 1 new-1 4 5 6 7 8 9], set.order
      StoreListing.sync_set(set, paths, origins)
      assert_equal 1, set.uploads.size
    end
  end
end
