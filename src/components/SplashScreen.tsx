/**
 * SplashScreen - Initial loading screen shown on app startup
 * 
 * Displays the product name "Elevate360Studio" for a few seconds
 * before transitioning to the workspace selector.
 */

import React, { useEffect } from 'react';
import './SplashScreen.css';

export interface SplashScreenProps {
    /**
     * Duration in milliseconds to show the splash screen
     * @default 3000
     */
    duration?: number;

    /**
     * Callback when splash screen timeout completes
     */
    onComplete: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
    duration = 3000,
    onComplete,
}) => {
    useEffect(() => {
        const timer = setTimeout(() => {
            onComplete();
        }, duration);

        return () => clearTimeout(timer);
    }, [duration, onComplete]);

    return (
        <div className="splash-screen">
            <div className="splash-content">
                <div className="splash-logo">🌐</div>
                <h1 className="splash-title">Elevate360Studio</h1>
                <p className="splash-subtitle">Immersive Learning Platform</p>
                <div className="splash-loader">
                    <div className="spinner" />
                </div>
            </div>
        </div>
    );
};
