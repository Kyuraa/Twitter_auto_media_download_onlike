// ==UserScript==
// @name         Twitter/X Auto-Download Media on Like
// @namespace    http://tampermonkey.net/
// @version      4.0
// @description  Automatically download images/videos at max quality when liking a post
// @author       Kyuraa
// @match        https://twitter.com/*
// @match        https://x.com/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @connect      twitter-video-download.com
// @connect      twimg.com
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    const downloadedPosts = new Set();
    const apiEndpoint = "https://twitter-video-download.com/en/tweet/";

    // Function to get video URLs from external API
    async function getVideoUrlsFromTweetId(tweetId) {
        const payload = {
            "url": `${apiEndpoint}${tweetId}`,
            "headers": {
                "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
                "accept-language": "en-US,en;q=0.9",
                "cache-control": "max-age=0",
                "sec-fetch-dest": "document",
                "sec-fetch-mode": "navigate",
                "sec-fetch-site": "same-origin",
                "sec-fetch-user": "?1"
            },
            "referrer": "https://twitter-video-download.com/en",
            "referrerPolicy": "strict-origin-when-cross-origin",
            "method": "GET",
            "mode": "cors",
            "credentials": "omit"
        };

        try {
            const request = await GM.xmlHttpRequest(payload);
            const regex = /https:\/\/[a-zA-Z0-9_-]+\.twimg\.com\/[a-zA-Z0-9_\-./]+\.mp4/g;
            const text = request.responseText;
            const links = text.match(regex);

            if (!links || links.length === 0) return null;

            // Calculate size based on resolution
            function calculateSize(resolution) {
                const parts = resolution.split("x");
                const width = parseInt(parts[0]);
                const height = parseInt(parts[1]);
                return width * height;
            }

            // Map links to objects with resolution and size
            const linkObjects = links.map(link => {
                const resolutionMatch = link.match(/\/(\d+x\d+)\//);
                const resolution = resolutionMatch ? resolutionMatch[1] : "";
                const size = calculateSize(resolution);
                return { link, resolution, size };
            });

            // Sort by size (ascending)
            linkObjects.sort((a, b) => a.size - b.size);

            // Deduplicate
            const uniqueLinks = new Set();
            const deduplicatedLinks = [];

            for (const obj of linkObjects) {
                if (!uniqueLinks.has(obj.link)) {
                    uniqueLinks.add(obj.link);
                    deduplicatedLinks.push(obj.link);
                }
            }

            // Check if it's a GIF
            const isGif = links[0].startsWith('https://video.twimg.com/tweet_video/');

            let lq = null;
            let hq = null;

            if (isGif) {
                lq = links[0];
            } else {
                lq = deduplicatedLinks[0];
                if (deduplicatedLinks.length > 1) hq = deduplicatedLinks[deduplicatedLinks.length - 1];
                // First quality is very bad, swap to second (medium) if available
                if (deduplicatedLinks.length > 2) lq = deduplicatedLinks[1];
            }

            return { lq, hq, isGif };
        } catch (error) {
            console.error('Error fetching video URLs:', error);
            return null;
        }
    }

    // Function to download file
    function downloadFile(url, filename) {
        console.log('Downloading:', filename);
        
        GM.xmlHttpRequest({
            method: 'GET',
            url: url,
            responseType: 'blob',
            onload: function(response) {
                const blob = response.response;
                const link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                link.setAttribute('download', filename);
                link.click();
                URL.revokeObjectURL(link.href);
                console.log(`✓ Downloaded: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`);
            },
            onerror: function(error) {
                console.error(`✗ Download failed: ${filename}`, error);
            },
            onprogress: function(progressEvent) {
                if (progressEvent.lengthComputable) {
                    const percentComplete = Math.round((progressEvent.loaded / progressEvent.total) * 100);
                    console.log(`Downloading ${filename}: ${percentComplete}%`);
                }
            }
        });
    }

    // Function to get original image URL
    function getOriginalImageUrl(imgUrl) {
        if (imgUrl.includes('pbs.twimg.com/media/')) {
            return imgUrl.replace(/([?&]name=)(small|medium|large|900x900|4096x4096)/, '$1orig');
        }
        return imgUrl;
    }

    // Function to get tweet ID from article element
    function getTweetId(article) {
        const link = article.querySelector('a[href*="/status/"]');
        if (link) {
            const match = link.href.match(/\/status\/(\d+)/);
            return match ? match[1] : null;
        }
        return null;
    }

    // Function to get username from article element
    function getUsername(article) {
        const userLink = article.querySelector('a[href^="/"][role="link"]');
        if (userLink) {
            const match = userLink.href.match(/\.com\/([^\/]+)/);
            if (match && match[1] && !match[1].includes('status')) {
                return match[1];
            }
        }
        
        const userElement = article.querySelector('[data-testid="User-Name"]');
        if (userElement) {
            const link = userElement.querySelector('a');
            if (link) {
                const match = link.href.match(/\.com\/([^\/]+)/);
                if (match && match[1]) {
                    return match[1];
                }
            }
        }
        
        return 'unknown';
    }

    // Function to check if video is a GIF
    function isGifVideo(article) {
        const videoPlayerElement = article.querySelector('[data-testid="videoPlayer"]');
        if (!videoPlayerElement) return false;
        
        const spanElement = videoPlayerElement.querySelector('div[dir="ltr"] > span');
        if (spanElement && spanElement.innerText === "GIF") {
            return true;
        }
        
        return false;
    }

    // Function to download media from a tweet
    async function downloadTweetMedia(article) {
        const tweetId = getTweetId(article);
        if (!tweetId || downloadedPosts.has(tweetId)) {
            return;
        }

        downloadedPosts.add(tweetId);
        const username = getUsername(article);
        console.log(`Processing tweet from @${username}: ${tweetId}`);

        // Download images
        const images = article.querySelectorAll('img[src*="pbs.twimg.com/media/"]');
        if (images.length > 0) {
            images.forEach((img, index) => {
                const originalUrl = getOriginalImageUrl(img.src);
                const extension = originalUrl.includes('format=jpg') ? 'jpg' : 
                                originalUrl.includes('format=png') ? 'png' : 'jpg';
                const filename = `twit_${username}_${tweetId}_img${index + 1}.${extension}`;
                
                downloadFile(originalUrl, filename);
            });
        }

        // Check if tweet has video
        const hasVideo = article.querySelector('video') !== null;
        
        if (hasVideo) {
            const isGif = isGifVideo(article);
            
            if (isGif) {
                // GIF: Use API to get the URL
                console.log('GIF detected, fetching URL from API...');
                const videoData = await getVideoUrlsFromTweetId(tweetId);
                
                if (videoData && videoData.lq) {
                    const filename = `twit_${username}_${tweetId}_GIF.mp4`;
                    downloadFile(videoData.lq, filename);
                } else {
                    console.log('Could not fetch GIF URL from API');
                }
            } else {
                // Video: Use API for best quality
                console.log('Video detected, fetching URL from API...');
                const videoData = await getVideoUrlsFromTweetId(tweetId);
                
                if (videoData) {
                    // Download highest quality available
                    if (videoData.hq) {
                        const filename = `twit_${username}_${tweetId}_video_HQ.mp4`;
                        downloadFile(videoData.hq, filename);
                    } else if (videoData.lq) {
                        const filename = `twit_${username}_${tweetId}_video.mp4`;
                        downloadFile(videoData.lq, filename);
                    }
                } else {
                    console.log('Could not fetch video URL from API');
                }
            }
        }
    }

    // Function to find the parent tweet article
    function findParentArticle(element) {
        let current = element;
        while (current && current !== document.body) {
            if (current.tagName === 'ARTICLE') {
                return current;
            }
            current = current.parentElement;
        }
        return null;
    }

    // Listen for clicks on like buttons
    document.addEventListener('click', (e) => {
        const target = e.target;
        const likeButton = target.closest('[data-testid="like"]');
        
        if (likeButton) {
            console.log('Like button clicked!');
            const article = findParentArticle(likeButton);
            
            if (article) {
                setTimeout(() => {
                    downloadTweetMedia(article);
                }, 500);
            }
        }
    }, true);

    console.log('Twitter/X Auto-Download on Like script loaded!');
    console.log('Video downloading via twitter-video-download.com API');
})();