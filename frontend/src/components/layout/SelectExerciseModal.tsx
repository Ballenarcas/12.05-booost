import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Search, Plus, Dumbbell, Pencil, Sparkles } from 'lucide-react';
import { fetchExerciseMuscleGroups, fetchExercises, getCurrentUser, isPremiumActive, PREMIUM_UPDATED_EVENT } from '../../services/api';
import MediaCredit from '../workout/MediaCredit';
import { useNavigate } from 'react-router-dom';
import type { Exercise } from '../../types';
import { useT, valueLabel } from '../../i18n';
import { describeError } from '../../utils/errors.js'
import { useDialogBehavior } from '../../utils/useDialogBehavior';

interface SelectExerciseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectExercise: (exercise: Exercise) => void;
  onCreateCustom?: () => void;
  excludedExerciseIds?: string[];
  excludedExerciseNames?: string[];
}

export const SelectExerciseModal: React.FC<SelectExerciseModalProps> = ({
  isOpen,
  onClose,
  onSelectExercise,
  onCreateCustom,
  excludedExerciseIds = [],
  excludedExerciseNames = [],
}) => {
  const t = useT();
  const navigate = useNavigate();
  // Escape closes it and focus returns to the opener; the search field keeps its autofocus.
  useDialogBehavior(isOpen, onClose);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMuscleGroup, setSelectedMuscleGroup] = useState('');
  const [muscleGroups, setMuscleGroups] = useState<string[]>([]);
  const [muscleGroupsLoaded, setMuscleGroupsLoaded] = useState(false);
  const [muscleGroupError, setMuscleGroupError] = useState<string | null>(null);
  const [resolvedExerciseRequest, setResolvedExerciseRequest] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPremium, setIsPremium] = useState(() => isPremiumActive(getCurrentUser()));

  const exerciseRequestKey = `${searchQuery}|${selectedMuscleGroup}`;
  const loading = isOpen && resolvedExerciseRequest !== exerciseRequestKey;

  useEffect(() => {
    const syncPremium = () => setIsPremium(isPremiumActive(getCurrentUser()));
    syncPremium();
    window.addEventListener(PREMIUM_UPDATED_EVENT, syncPremium);
    window.addEventListener('storage', syncPremium);
    return () => {
      window.removeEventListener(PREMIUM_UPDATED_EVENT, syncPremium);
      window.removeEventListener('storage', syncPremium);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    fetchExerciseMuscleGroups()
      .then((groups) => {
        if (isCurrent) {
          setMuscleGroups(groups);
          setMuscleGroupError(null);
          setMuscleGroupsLoaded(true);
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setMuscleGroupError(describeError(error, t('picker.errorGroups')));
          setMuscleGroupsLoaded(true);
        }
      });
    return () => { isCurrent = false; };
  }, [isOpen, t]);

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    fetchExercises({
      q: searchQuery.trim() || undefined,
      muscle_group: selectedMuscleGroup || undefined,
      limit: 30,
      compact: true,
    })
      .then((response) => {
        if (isCurrent) {
          setExercises(response.items);
          setLoadError(null);
          setResolvedExerciseRequest(exerciseRequestKey);
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setLoadError(describeError(error, t('picker.errorExercises')));
          setResolvedExerciseRequest(exerciseRequestKey);
        }
      });
    return () => { isCurrent = false; };
  }, [searchQuery, selectedMuscleGroup, isOpen, exerciseRequestKey, t]);

  if (!isOpen) return null;

  const excludedIds = new Set(excludedExerciseIds);
  const excludedNames = new Set(excludedExerciseNames.map((name) =>
    name.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase()))
  const availableExercises = exercises.filter((exercise) =>
    !excludedIds.has(exercise.id) &&
    !excludedNames.has(exercise.name.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase()))

  const handleCreateCustom = () => {
    const activePremium = isPremiumActive(getCurrentUser());
    onClose();
    if (!activePremium) {
      navigate('/premium');
      return;
    }
    if (onCreateCustom) {
      onCreateCustom();
    } else {
      navigate('/exercises/custom');
    }
  };

  return createPortal(
    // A full page over the current one, portaled out of it, so it carries the theme classes itself.
    <div
      className="hifi-screen hifi-theme exercise-picker"
      role="dialog"
      aria-modal="true"
      aria-labelledby="select-exercise-title"
    >
      <header className="exercise-picker-header">
        <button className="icon-button" type="button" onClick={onClose} aria-label={t('common.back')}>
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <h1 id="select-exercise-title" className="hifi-page-title">{t('picker.title')}</h1>
      </header>

      <div className="exercise-picker-search">
        <input
          type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('picker.search')} aria-label={t('picker.searchShort')} autoFocus
        />
        <Search size={18} aria-hidden="true" />
      </div>

      <div className="exercise-picker-groups" role="group" aria-label={t('picker.filterAria')}>
        {['', ...muscleGroups].map((group) => (
          <button
            key={group || 'all'}
            type="button"
            className="exercise-picker-group"
            aria-pressed={selectedMuscleGroup === group}
            onClick={() => setSelectedMuscleGroup(group)}
          >
            {group ? valueLabel(t, 'muscle', group) : t('picker.allGroups')}
          </button>
        ))}
      </div>
      {muscleGroupError && <p className="exercise-picker-note" role="alert">{muscleGroupError}</p>}
      {!muscleGroupsLoaded && <p className="exercise-picker-note" role="status">{t('picker.loadingGroups')}</p>}

      <ul className="exercise-picker-list" aria-busy={loading}>
        {loading ? (
          <li className="exercise-picker-note" role="status">{t('picker.loading')}</li>
        ) : loadError ? (
          <li className="exercise-picker-note is-error" role="alert">{loadError}</li>
        ) : availableExercises.length === 0 ? (
          <li className="exercise-picker-note">{t('picker.none')}</li>
        ) : (
          availableExercises.map((ex) => (
            <li key={ex.id} className="exercise-picker-row">
              <button
                type="button"
                className="exercise-picker-pick"
                aria-label={t('picker.addAria', { name: ex.name })}
                onClick={() => { onSelectExercise(ex); onClose(); }}
              >
                {ex.images?.[0]
                  ? <img src={ex.images[0]} alt="" width={72} height={72} />
                  : <span className="exercise-picker-placeholder" aria-hidden="true"><Dumbbell size={26} /></span>}
                <span className="exercise-picker-copy">
                  <span className="exercise-picker-name">
                    {ex.name}
                    {ex.is_custom && <span className="exercise-picker-tag">{t('picker.customTag')}</span>}
                  </span>
                  <span className="exercise-picker-muscle">
                    {valueLabel(t, 'muscle', ex.muscle_group || ex.muscles?.[0] || ex.category || 'General')}
                  </span>
                </span>
                <span className="exercise-picker-add" aria-hidden="true"><Plus size={18} /></span>
              </button>
              {ex.is_custom && (
                <button
                  type="button"
                  className="exercise-picker-edit"
                  aria-label={t('fav.editAria', { name: ex.name })}
                  onClick={() => { onClose(); navigate(`/exercises/custom/${ex.id}`); }}
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
              )}
            </li>
          ))
        )}
      </ul>

      <footer className="exercise-picker-footer">
        <MediaCredit />
        {!isPremium && (
          <span className="exercise-picker-premium">
            <Sparkles size={12} aria-hidden="true" /> {t('picker.premiumFeature')}
          </span>
        )}
        <button className="hifi-pill" type="button" onClick={handleCreateCustom}>
          {isPremium ? t('picker.createCustom') : t('picker.createCustomUpgrade')}
        </button>
      </footer>
    </div>,
    document.body,
  );
};

export default SelectExerciseModal;
