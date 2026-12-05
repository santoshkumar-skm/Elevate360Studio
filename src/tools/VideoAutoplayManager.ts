/**
 * Manages autoplay for videos that are blocked by browser policies.
 * Tracks videos that failed to autoplay and plays them on first user interaction.
 */
export class VideoAutoplayManager {
    private static _pendingVideos: HTMLVideoElement[] = [];
    private static _initialized = false;
    private static _hasUserInteracted = false;

    /**
     * Initialize the global user interaction listener (only once)
     */
    public static initialize(): void {
        if (this._initialized) {
            return;
        }

        this._initialized = true;

        // Listen for any user interaction
        const playPendingVideos = () => {
            if (this._hasUserInteracted) {
                return;
            }

            this._hasUserInteracted = true;
            console.log(`User interaction detected, attempting to play ${this._pendingVideos.length} pending videos`);

            // Try to play all pending videos
            const videosToPlay = [...this._pendingVideos];
            this._pendingVideos = [];

            videosToPlay.forEach((video) => {
                video.play().then(() => {
                    console.log('Successfully played pending video');
                }).catch((error) => {
                    console.warn('Failed to play pending video after user interaction:', error);
                });
            });

            // Remove listeners after first interaction
            document.removeEventListener('click', playPendingVideos);
            document.removeEventListener('keydown', playPendingVideos);
            document.removeEventListener('touchstart', playPendingVideos);
        };

        // Add listeners for various user interactions
        document.addEventListener('click', playPendingVideos);
        document.addEventListener('keydown', playPendingVideos);
        document.addEventListener('touchstart', playPendingVideos);
    }

    /**
     * Attempt to play a video, and if it fails, add it to pending list
     * @param video The video element to play
     * @param force If true, play immediately without queueing (for user-initiated actions)
     */
    public static async playVideo(video: HTMLVideoElement, force: boolean = false): Promise<void> {
        // If user has already interacted or this is a forced play, just play it
        if (this._hasUserInteracted || force) {
            try {
                await video.play();
                console.log('Video playing successfully');
            } catch (error) {
                console.warn('Video play failed:', error);
                if (!force) {
                    // Add to pending if it failed and wasn't forced
                    this._addPendingVideo(video);
                }
            }
            return;
        }

        // Try to play, and if it fails due to autoplay policy, queue it
        try {
            await video.play();
            console.log('Video playing successfully');
        } catch (error: any) {
            if (error.name === 'NotAllowedError') {
                console.log('Video autoplay blocked, adding to pending list');
                this._addPendingVideo(video);
            } else {
                console.warn('Video play failed with unexpected error:', error);
            }
        }
    }

    /**
     * Add a video to the pending list
     */
    private static _addPendingVideo(video: HTMLVideoElement): void {
        if (!this._pendingVideos.includes(video)) {
            this._pendingVideos.push(video);
        }
    }

    /**
     * Remove a video from the pending list (when disposed)
     */
    public static removePendingVideo(video: HTMLVideoElement): void {
        const index = this._pendingVideos.indexOf(video);
        if (index !== -1) {
            this._pendingVideos.splice(index, 1);
        }
    }

    /**
     * Check if user has interacted with the page
     */
    public static hasUserInteracted(): boolean {
        return this._hasUserInteracted;
    }

    /**
     * Reset the manager (for testing purposes)
     */
    public static reset(): void {
        this._pendingVideos = [];
        this._hasUserInteracted = false;
        this._initialized = false;
    }
}
