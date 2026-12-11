//
//  WImageView.swift
//  MyWalletAir
//
//  Created by Sina on 10/16/24.
//

import Kingfisher
import UIKit
import WalletCore

public class WImageView: UIImageView {    
    private static let fadeInDuration: TimeInterval = 0.2

    private var imageLoadGeneration = 0
    /// The address `loadImage` shows the picture of
    private var imageURL: URL?

    /// Whether the picture at `url` is in memory, which `loadImage` shows at once rather than after it loads
    public static func isImageInMemory(url: URL) -> Bool {
        ImageCache.default.memoryStorage.isCached(forKey: url.cacheKey)
    }

    /// Loads the pictures at `urls` into memory, so `loadImage` shows them at once, and calls `completion` once they
    /// have all loaded or failed, or after `timeout`, whichever comes first
    public static func preloadImages(
        urls: [URL],
        timeout: TimeInterval,
        completion: @escaping @MainActor () -> Void
    ) {
        let preload = ImagePreload(count: urls.count, completion: completion)
        for url in urls {
            Task { @MainActor in
                _ = try? await KingfisherManager.shared.retrieveImage(with: url)
                preload.finishOne()
            }
        }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(max(0, timeout)))
            preload.complete()
        }
    }

    /// `fadesIn`: a picture that has to download fades in, and one already in the cache shows at once
    public func loadImage(url: URL?, fadesIn: Bool = false, completion: ((Bool) -> Void)? = nil) {
        imageLoadGeneration += 1
        let generation = imageLoadGeneration
        kf.cancelDownloadTask()
        image = nil
        imageURL = url
        guard let url else {
            completion?(false)
            return
        }
        kf.setImage(
            with: url,
            options: fadesIn ? [.transition(.fade(Self.fadeInDuration))] : nil
        ) { [weak self] result in
            guard self?.imageLoadGeneration == generation else { return }
            switch result {
            case .success:
                completion?(true)
            case .failure:
                completion?(false)
            }
        }
    }

    /// Puts the picture shown from `loadImage` in memory, so another view that loads the same address shows it at once
    /// rather than reading it from the disk or the network again
    public func keepImageInMemory() {
        guard let image, let imageURL else { return }
        ImageCache.default.memoryStorage.store(value: image, forKey: imageURL.cacheKey)
    }

    public func loadImage(for token: ApiToken) {
        imageLoadGeneration += 1
        imageURL = nil
        if let image = token.image?.nilIfEmpty {
            kf.cancelDownloadTask()
            kf.setImage(with: URL(string: image),
                                  options: [.transition(.fade(Self.fadeInDuration))])
        } else {
            kf.cancelDownloadTask()
            if let chain = getChainByNativeTokenId(token.tokenId) {
                image = chain.image
            } else {
                image = nil
            }
        }
    }
}

/// Pictures loading into memory, which call their completion once, when the last of them is done or time is up
@MainActor
private final class ImagePreload {
    private var remaining: Int
    private var completion: (@MainActor () -> Void)?

    init(count: Int, completion: @escaping @MainActor () -> Void) {
        remaining = count
        self.completion = completion
        if count == 0 { complete() }
    }

    func finishOne() {
        remaining -= 1
        if remaining <= 0 { complete() }
    }

    func complete() {
        let completion = completion
        self.completion = nil
        completion?()
    }
}
