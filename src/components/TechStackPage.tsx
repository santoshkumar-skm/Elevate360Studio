/**
 * TechStackPage - Displays the complete technology stack
 * 
 * Shows all frontend, backend, infrastructure, and development tools
 * organized by category with descriptions and version information.
 * 
 * Last Updated: April 22, 2026
 */

import React, { useState } from 'react';
import './TechStackPage.css';
import {
  categoryDescriptions,
  categoryLabels,
  categoryOrder,
  type ScriptImportance,
  type TechCategory,
  techStackData,
} from '../data/techStackData';

export const TechStackPage: React.FC = () => {
  const [expandedCategory, setExpandedCategory] = useState<TechCategory | null>('frontend');

  const scriptImportanceWeight: Record<ScriptImportance, number> = {
    High: 3,
    Medium: 2,
    Low: 1,
  };

  const getCategoryTechs = (category: TechCategory) => {
    return techStackData
      .filter((tech) => tech.category === category)
      .sort((a, b) => {
        const weightDiff = scriptImportanceWeight[b.importance] - scriptImportanceWeight[a.importance];
        return weightDiff !== 0 ? weightDiff : a.name.localeCompare(b.name);
      });
  };

  const getSortedScripts = (scriptReferences: NonNullable<(typeof techStackData)[number]['keyScripts']>) => {
    return [...scriptReferences].sort((a, b) => a.scriptName.localeCompare(b.scriptName));
  };

  const getImportanceBadgeClass = (importance: ScriptImportance) => {
    return `tech-importance tech-importance-${importance.toLowerCase()}`;
  };

  return (
    <div className="tech-stack-container">
      <div className="tech-stack-header">
        <div className="header-content">
          <h1>Technology Stack</h1>
          <p className="header-subtitle">WebXRTraining Project Architecture & Dependencies</p>
          <p className="last-updated">Source of truth: shared tech stack data module</p>
        </div>
        <button className="close-btn" onClick={() => window.close()}>✕</button>
      </div>

      <div className="tech-stack-content">
        {categoryOrder.map((category) => (
          <div key={category} className="category-section">
            <button
              className={`category-header ${expandedCategory === category ? 'expanded' : ''}`}
              onClick={() => setExpandedCategory(expandedCategory === category ? null : category)}
            >
              <span className="category-title">{categoryLabels[category]}</span>
              <span className="category-count">{getCategoryTechs(category).length}</span>
              <span className="expand-icon">›</span>
            </button>

            {expandedCategory === category && (
              <div className="category-content">
                <p className="category-description">{categoryDescriptions[category]}</p>
                <div className="tech-items">
                  {getCategoryTechs(category).map((tech) => (
                    <div key={tech.name} className="tech-item">
                      <div className="tech-header">
                        <div className="tech-name-wrap">
                          <h3 className="tech-name">{tech.name}</h3>
                          <span className={getImportanceBadgeClass(tech.importance)}>{tech.importance}</span>
                          {tech.keyScripts && tech.keyScripts.length > 0 && (
                            <div className="script-tooltip-wrapper" tabIndex={0}>
                              <span className="script-tooltip-trigger">Key scripts</span>
                              <div className="script-tooltip-content" role="tooltip">
                                <p className="script-tooltip-title">Implementation scripts</p>
                                <ul className="script-tooltip-list">
                                  {getSortedScripts(tech.keyScripts).map((scriptRef) => (
                                    <li key={`${tech.name}-${scriptRef.scriptName}`}>
                                      <span className="script-name-text">{scriptRef.scriptName}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          )}
                        </div>
                        {tech.version && <span className="tech-version">{tech.version}</span>}
                      </div>
                      <ul className="tech-bullet-list">
                        <li>
                          <strong>Usage:</strong> {tech.usageArea}
                        </li>
                        {tech.details && tech.details.length > 0 && (
                          <li>
                            <strong>Details:</strong>
                            <ul className="tech-details-list">
                              {tech.details.map((detail) => (
                                <li key={`${tech.name}-${detail}`}>{detail}</li>
                              ))}
                            </ul>
                          </li>
                        )}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="tech-stack-footer">
        <p>Update src/data/techStackData.ts to keep this page current.</p>
      </div>
    </div>
  );
};
