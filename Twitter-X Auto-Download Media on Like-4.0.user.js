// ==UserScript==
// @name         Twitter/X Auto-Download Media on Like
// @namespace    http://tampermonkey.net/
// @version      4.1
// @description  Automatically download images/videos at max quality when liking a post
// @author       Kyuraa
// @match        https://twitter.com/*
// @match        https://x.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @connect      cdn.syndication.twimg.com
// @connect      api.fxtwitter.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @connect      twimg.com
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    const downloadedPosts = new Set();

    // ---------- Media lookup ----------
    // Every lookup returns a list of { type: 'photo' | 'video' | 'gif', url }

    async function fetchJson(url) {
        const response = await GM.xmlHttpRequest({ method: 'GET', url });
        if (response.status !== 200) throw new Error(`HTTP ${response.status} from ${url}`);
        return JSON.parse(response.responseText);
    }

    // X's own embed endpoint. Does not serve age-restricted posts.
    async function getMediaFromSyndication(tweetId) {
        const data = await fetchJson(`https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&token=a`);
        if (data.__typename !== 'Tweet') throw new Error(`post not available (${data.__typename})`);

        const details = [...(data.mediaDetails || []), ...(data.quoted_tweet?.mediaDetails || [])];
        return details.map(media => {
            if (media.type === 'photo') return { type: 'photo', url: media.media_url_https };

            const best = (media.video_info?.variants || [])
                .filter(v => v.content_type === 'video/mp4' || v.url.includes('.mp4'))
                .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
            return best && { type: media.type === 'animated_gif' ? 'gif' : 'video', url: best.url };
        }).filter(Boolean);
    }

    // Third-party backup, used when the embed endpoint refuses the post
    async function getMediaFromFxTwitter(tweetId) {
        const data = await fetchJson(`https://api.fxtwitter.com/status/${tweetId}`);
        if (!data.tweet) throw new Error(`post not available (${data.message})`);

        return [...(data.tweet.media?.all || []), ...(data.tweet.quote?.media?.all || [])]
            .filter(media => ['photo', 'video', 'gif'].includes(media.type))
            .map(media => ({ type: media.type, url: media.url }));
    }

    // Last resort: whatever images are on the page (videos only exist there as blobs)
    function getMediaFromPage(article) {
        if (!article) return [];
        return [...article.querySelectorAll('img[src*="pbs.twimg.com/media/"]')]
            .filter(img => !img.closest('[data-testid="videoPlayer"]'))
            .map(img => ({ type: 'photo', url: img.src }));
    }

    async function getMedia(tweetId, article) {
        for (const lookup of [getMediaFromSyndication, getMediaFromFxTwitter]) {
            try {
                return await lookup(tweetId);
            } catch (error) {
                console.warn(`${lookup.name} failed for ${tweetId}:`, error);
            }
        }
        return getMediaFromPage(article);
    }

    // ---------- Downloading ----------

    // Resolves to true if the file was downloaded
    async function downloadFile(url, filename) {
        console.log('Downloading:', filename);
        try {
            const response = await GM.xmlHttpRequest({ method: 'GET', url, responseType: 'blob' });
            if (response.status !== 200) throw new Error(`HTTP ${response.status}`);

            const blob = response.response;
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.setAttribute('download', filename);
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 10000);
            console.log(`✓ Downloaded: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`);
            return true;
        } catch (error) {
            console.error(`✗ Download failed: ${filename}`, error);
            return false;
        }
    }

    // Turns any pbs.twimg.com/media URL into its original-quality version
    function getOriginalImage(imgUrl) {
        const url = new URL(imgUrl);
        const extMatch = url.pathname.match(/\.(\w+)$/);
        const extension = url.searchParams.get('format') || (extMatch && extMatch[1]) || 'jpg';
        const path = url.pathname.replace(/\.\w+$/, '');
        return { url: `${url.origin}${path}?format=${extension}&name=orig`, extension };
    }

    async function downloadTweetMedia(post, article) {
        const { tweetId, username } = post;
        if (downloadedPosts.has(tweetId)) return;
        downloadedPosts.add(tweetId);

        console.log(`Processing tweet from @${username}: ${tweetId}`);
        const mediaList = await getMedia(tweetId, article);
        if (mediaList.length === 0) console.log('No media found in this post');

        const prefix = `twit_${username}_${tweetId}`;
        const counts = { photo: 0, video: 0, gif: 0 };
        const results = await Promise.all(mediaList.map(media => {
            const n = ++counts[media.type];
            if (media.type === 'photo') {
                const { url, extension } = getOriginalImage(media.url);
                return downloadFile(url, `${prefix}_img${n}.${extension}`);
            }
            const suffix = n > 1 ? n : '';
            if (media.type === 'gif') {
                const extension = /\.gif(\?|$)/.test(media.url) ? 'gif' : 'mp4';
                return downloadFile(media.url, `${prefix}_GIF${suffix}.${extension}`);
            }
            return downloadFile(media.url, `${prefix}_video_HQ${suffix}.mp4`);
        }));

        // Nothing saved: let a later re-like try again
        if (!results.includes(true)) downloadedPosts.delete(tweetId);
    }

    // ---------- Page structure ----------

    // Returns the like button containing the element, or null
    function findLikeButton(element) {
        const button = element.closest('button, [role="button"]');
        if (!button) return null;
        if (button.closest('[data-engagement-action="like"]')) return button;
        // In case X drops that attribute: recognise the heart icon
        if (button.querySelector('.x-engagement-pill :is(use[href="#icon-heart"], [data-icon^="icon-heart"])')) return button;
        // Old layout (there, an already liked post has data-testid="unlike")
        if (button.matches('[data-testid="like"]')) return button;
        return null;
    }

    function isAlreadyLiked(button) {
        return button.getAttribute('aria-pressed') === 'true' ||
            button.querySelector('[data-icon="icon-heart-fill"]') !== null;
    }

    function parsePostPath(path) {
        const match = path.match(/^\/([^/]+)\/status\/(\d+)/);
        return match && { username: match[1], tweetId: match[2] };
    }

    // Returns { username, tweetId } of the liked post, or null
    function getPost(article) {
        if (article) {
            const posts = [...article.querySelectorAll('a[href*="/status/"]')]
                .filter(a => a.closest('article') === article) // skip quoted posts
                .map(a => parsePostPath(a.pathname))
                .filter(Boolean);
            // Links in the text can point to other posts, so prefer the author's own
            const author = article.querySelector('[data-post-avatar] a')?.pathname.slice(1).toLowerCase();
            const post = posts.find(p => p.username.toLowerCase() === author) || posts[0];
            if (post) return post;
        }
        // Photo/video viewer: the post is in the address bar
        return parsePostPath(location.pathname);
    }

    // Capture phase, so this sees the button before X flips it to "liked"
    document.addEventListener('click', (e) => {
        if (!(e.target instanceof Element)) return;
        const likeButton = findLikeButton(e.target);
        if (!likeButton || isAlreadyLiked(likeButton)) return;

        const article = likeButton.closest('article');
        const post = getPost(article);
        if (!post) {
            console.warn('Like clicked, but could not work out which post it belongs to');
            return;
        }
        downloadTweetMedia(post, article).catch(error => {
            downloadedPosts.delete(post.tweetId);
            console.error('Download on like failed:', error);
        });
    }, true);

    console.log('Twitter/X Auto-Download on Like script loaded!');
})();
