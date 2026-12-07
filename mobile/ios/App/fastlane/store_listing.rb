require 'digest'
require 'json'

module StoreListing
  VERSION_FIELDS = %w[description keywords marketing_url support_url promotional_text].freeze
  APP_FIELDS = { 'name' => :name, 'subtitle' => :subtitle, 'privacy_url' => :privacy_policy_url }.freeze
  SCREENSHOT_STATES = %w[PREPARE_FOR_SUBMISSION DEVELOPER_REJECTED REJECTED METADATA_REJECTED].freeze
  SCREENSHOT_DISPLAYS = { 'iphone' => 'APP_IPHONE_67', 'ipad' => 'APP_IPAD_PRO_3GEN_129' }.freeze
  DISPLAY_TYPE = /\A(?:APP|IMESSAGE_APP)_[A-Z0-9_]+\z/

  def self.update(app, version_number, directory, mode, changelog: nil)
    version = app.get_edit_app_store_version(platform: 'IOS')
    unless version && version.version_string == version_number
      stop('The requested version is not the editable iOS version.')
    end
    state = version.app_version_state || version.app_store_state
    if mode == 'all' && !SCREENSHOT_STATES.include?(state)
      stop("Apple locks screenshots in #{state}. Select text only, or remove the submission from review in App Store Connect.")
    end
    localizations = version.get_app_store_version_localizations.to_h { |entry| [entry.locale, entry] }
    metadata = read_metadata(directory, mode)
    if mode == 'promotional_text' && metadata.none? { |_, fields| fields.key?('promotional_text') }
      stop('The listing has no promotional text.')
    end

    screenshots = mode == 'all' ? read_screenshots(directory) : {}
    stop('Screenshot locale is missing listing text.') unless (screenshots.keys.map(&:first) - metadata.keys).empty?
    info = nil
    app_localizations = nil
    metadata.each do |locale, fields|
      fields = fields.select { |field, _| field == 'promotional_text' } if mode == 'promotional_text'
      next if fields.empty?
      unless localizations.key?(locale)
        stop('Promotional text requires an existing localization.') if mode == 'promotional_text'
        attributes = { locale: locale }
        attributes[:whatsNew] = changelog if changelog
        localizations[locale] = version.create_app_store_version_localization(attributes: attributes)
      end
      localization = localizations.fetch(locale)
      update_fields(localization, fields.select { |field, _| VERSION_FIELDS.include?(field) })
      details = fields.select { |field, _| APP_FIELDS.key?(field) }.transform_keys { |field| APP_FIELDS.fetch(field) }
      next if details.empty?
      unless app_localizations
        info = app.fetch_edit_app_info
        readable_info = info || app.fetch_live_app_info
        stop('App information is unavailable for this version.') unless readable_info
        app_localizations = readable_info.get_app_info_localizations.to_h { |entry| [entry.locale, entry] }
      end
      record = app_localizations[locale]
      unless info
        next if record && details.all? { |key, value| record.public_send(key).to_s == value }
        stop('App-level listing fields are locked for this version.')
      end
      record ||= info.create_app_info_localization(attributes: { locale: locale })
      update_fields(record, details)
    end
    origins_path = File.join(directory, 'screenshot-origins.json')
    origins = File.exist?(origins_path) ? JSON.parse(File.read(origins_path)) : {}
    screenshots.each do |(locale, display), paths|
      localization = localizations.fetch(locale)
      sets = localization.get_app_screenshot_sets
      set = sets.find { |item| item.screenshot_display_type == display }
      set ||= localization.create_app_screenshot_set(attributes: { screenshotDisplayType: display })
      sync_set(set, paths, origins)
    end
  end

  def self.read_metadata(directory, mode)
    root = File.join(directory, 'metadata')
    result = {}
    Dir.children(root).sort.each do |locale|
      stop('Invalid iOS metadata locale.') unless locale.match?(/\A[a-z]{2,3}(?:-[A-Za-z0-9]+)*\z/)
      result[locale] = Dir.children(File.join(root, locale)).to_h do |filename|
        field = File.basename(filename, '.txt')
        stop('Unsupported iOS listing field.') unless filename == "#{field}.txt" && (VERSION_FIELDS.include?(field) || APP_FIELDS.key?(field))
        value = File.read(File.join(root, locale, filename), encoding: 'UTF-8').strip
        if field == 'keywords' && mode != 'promotional_text'
          bytes = value.bytesize
          stop("iOS keywords for #{locale} exceed the 100-byte limit (#{bytes} UTF-8 bytes).") if bytes > 100
        end
        [field, value]
      end
    end
    stop('The iOS listing contains no text.') if result.values.all?(&:empty?)
    result
  end

  def self.read_screenshots(directory)
    require 'fastimage'
    root = File.join(directory, 'screenshots')
    groups = Hash.new { |hash, key| hash[key] = [] }
    Dir.glob('**/*', base: root).sort.each do |relative|
      path = File.join(root, relative)
      next if File.directory?(path)
      locale, display, number = parse_screenshot_path(relative)
      stop('Invalid screenshot image.') unless FastImage.size(path) && %i[jpeg png].include?(FastImage.type(path))
      paths = groups[[locale, display]]
      stop('Screenshots must be numbered consecutively from 01 to at most 10 per display.') unless number == paths.size + 1 && paths.size < 10
      paths << path
    end
    stop('No iOS screenshots found in the listing.') if groups.empty?
    groups
  end

  def self.parse_screenshot_path(relative)
    locale, folder, filename = relative.split('/', 3)
    if filename
      display = SCREENSHOT_DISPLAYS.fetch(folder, folder)
      number = /\A(\d{2})\.(?:png|jpe?g)\z/.match(filename)&.[](1)
    else
      # Older listings encode the display type in the filename
      number, display = /\A(\d{2})_(.+)\.(?:png|jpe?g)\z/.match(folder.to_s)&.captures
    end
    stop('Invalid screenshot filename or display folder.') unless number && DISPLAY_TYPE.match?(display)
    [locale, display, number.to_i]
  end

  def self.screenshot_folder(display)
    stop('Invalid screenshot display type.') unless DISPLAY_TYPE.match?(display)
    SCREENSHOT_DISPLAYS.key(display) || display
  end

  def self.sync_set(set, paths, origins)
    previous = Array(set.app_screenshots)
    remaining = previous.dup
    matches = paths.map do |path|
      checksum = Digest::MD5.file(path).hexdigest
      match = remaining.find { |shot| shot.complete? && [checksum, origins[checksum]].compact.include?(shot.source_file_checksum) }
      remaining.delete(match) if match
      match
    end
    return if matches == previous && remaining.empty?
    # Apple accepts ten images per display. Free only the slots needed before replacements finish uploading.
    [previous.size + matches.count(nil) - 10, 0].max.times { remaining.shift.delete! }
    ids = matches.each_with_index.map { |shot, index| (shot || set.upload_screenshot(path: paths[index])).id }
    remaining.each(&:delete!)
    set.reorder_screenshots(app_screenshot_ids: ids)
  end

  def self.update_fields(record, fields)
    changes = fields.reject { |key, value| record.public_send(key).to_s == value }
    record.update(attributes: changes.transform_keys(&:to_sym)) unless changes.empty?
  end

  def self.stop(message)
    File.open(ENV['GITHUB_STEP_SUMMARY'], 'a') { |file| file.puts(message) } if ENV['GITHUB_STEP_SUMMARY']
    raise message
  end
end
