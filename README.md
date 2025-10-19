# Twitter/X Auto-Download Media on Like

A Tampermonkey userscript that automatically downloads images and videos at maximum quality when you like a post on Twitter/X.

> **Note:** This is a personal script created for my own use.

## Features

- Downloads all images in a tweet at original quality
- Downloads videos at highest available quality
- Converts GIFs to actual GIF format
- Automatically organizes downloads with descriptive filenames

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) browser extension
2. Install this userscript
3. Like any tweet with media to automatically download it

## Usage

Simply like any tweet containing images or videos. The media will be automatically downloaded to your browser's default download location with filenames formatted as:
- Images: `twit_username_tweetid_img#.jpg`
- Videos: `twit_username_tweetid_video[_HQ].mp4`
- GIFs: `twit_username_tweetid_GIF.gif`