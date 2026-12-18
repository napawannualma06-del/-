import React, { useState, useMemo, useRef } from 'react';
import { 
  X, 
  Sparkles, 
  Search, 
  Check, 
  RotateCcw, 
  Smile,
  Save,
  Camera,
  Trash2,
  AlertCircle
} from 'lucide-react';
import { clsx } from 'clsx';
import { ANIMAL_LIST, AnimalCategory, AnimalAvatar, getAnimalProfile } from './AnimalAvatar';
import { useStore } from '../store/useStore';

const MAX_ORIGINAL_PHOTO_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_COMPRESSED_PHOTO_BYTES = 40 * 1024; // 40KB
const AVATAR_CANVAS_SIZE = 160;

async function compressProfilePhotoToDataUrl(file: File): Promise<string> {
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('กรุณาเลือกไฟล์รูปภาพเท่านั้น (image/*)');
  }
  if (file.size > MAX_ORIGINAL_PHOTO_BYTES) {
    throw new Error('ขนาดไฟล์ต้นฉบับต้องไม่เกิน 10MB กรุณาเลือกรูปที่เล็กลง');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาลองเลือกรูปอื่น'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('ไม่สามารถอ่านขนาดของรูปภาพได้');
    }

    const cropSize = Math.min(width, height);
    const sx = Math.floor((width - cropSize) / 2);
    const sy = Math.floor((height - cropSize) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_CANVAS_SIZE;
    canvas.height = AVATAR_CANVAS_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('อุปกรณ์นี้ไม่รองรับการประมวลผลรูปภาพ');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, AVATAR_CANVAS_SIZE, AVATAR_CANVAS_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, AVATAR_CANVAS_SIZE, AVATAR_CANVAS_SIZE);

    const qualitySteps = [0.75, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15, 0.1, 0.05];
    for (const q of qualitySteps) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.startsWith('data:image/jpeg;base64,') && dataUrl.length <= MAX_COMPRESSED_PHOTO_BYTES) {
        return dataUrl;
      }
    }

    throw new Error('ไม่สามารถย่อรูปให้มีขนาดไม่เกิน 40KB ได้ กรุณาเลือกรูปอื่น');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface AvatarSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const CATEGORIES: { id: AnimalCategory; label: string; icon: string }[] = [
  { id: 'all', label: 'ทั้งหมด', icon: '🐾' },
  { id: 'pets', label: 'สัตว์เลี้ยง', icon: '🐶' },
  { id: 'wild', label: 'สัตว์ป่า & สัตว์บก', icon: '🦁' },
  { id: 'aquatic', label: 'สัตว์น้ำ', icon: '🐬' },
  { id: 'birds', label: 'นก & แมลง', icon: '🦜' },
  { id: 'special', label: 'พิเศษ & ไดโนเสาร์', icon: '🦖' },
];

export function AvatarSelectorModal({
  isOpen,
  onClose,
  onSuccess,
}: AvatarSelectorModalProps) {
  const { user, updateAvatar } = useStore();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedCategory, setSelectedCategory] = useState<AnimalCategory>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEmoji, setSelectedEmoji] = useState<string>(user?.avatarEmoji || '');
  const [stagedPhoto, setStagedPhoto] = useState<string | null>(user?.avatarPhoto || null);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successToast, setSuccessToast] = useState(false);

  // Sync with current user when opening
  React.useEffect(() => {
    if (isOpen && user) {
      setSelectedEmoji(user.avatarEmoji || '');
      setStagedPhoto(user.avatarPhoto || null);
      setCustomInput('');
      setErrorMsg('');
      setSuccessToast(false);
    }
  }, [isOpen, user]);

  // Filtered animal list based on category & search term
  const filteredAnimals = useMemo(() => {
    return ANIMAL_LIST.filter((animal) => {
      const matchCategory = selectedCategory === 'all' || animal.category === selectedCategory;
      const matchSearch =
        searchTerm.trim() === '' ||
        animal.name.toLowerCase().includes(searchTerm.trim().toLowerCase()) ||
        animal.emoji.includes(searchTerm.trim());
      return matchCategory && matchSearch;
    });
  }, [selectedCategory, searchTerm]);

  // Determine current active preview profile
  const previewProfile = useMemo(() => {
    const seed = user?.username || user?.uid || 'user';
    return getAnimalProfile(seed, user?.role === 'admin', user?.name, selectedEmoji);
  }, [user, selectedEmoji]);

  const isDefault = !selectedEmoji;
  const currentSavedPhoto = user?.avatarPhoto || null;
  const hasPhotoChanged = currentSavedPhoto !== stagedPhoto;
  const hasEmojiChanged = (user?.avatarEmoji || '') !== selectedEmoji;
  const hasChanged = hasPhotoChanged || hasEmojiChanged;
  const canEditOwnAvatar = Boolean(user && !user.isRoleOnlyUser && !user.uid.startsWith('role_'));

  const handleSelectAnimal = (emoji: string) => {
    setSelectedEmoji(emoji);
    setCustomInput('');
    setErrorMsg('');
  };

  const handleCustomInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.trim();
    setCustomInput(val);
    if (val) {
      // Pick first emoji character if multiple entered
      setSelectedEmoji(val);
    }
    setErrorMsg('');
  };

  const handleResetToDefault = () => {
    setSelectedEmoji('');
    setCustomInput('');
    setErrorMsg('');
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!canEditOwnAvatar) {
      setErrorMsg('บัญชีนี้ไม่สามารถแก้ไขรูปโปรไฟล์ได้');
      return;
    }

    setProcessingPhoto(true);
    setErrorMsg('');
    try {
      const compressedDataUrl = await compressProfilePhotoToDataUrl(file);
      setStagedPhoto(compressedDataUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || 'ไม่สามารถอัปโหลดรูปภาพได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleRemovePhoto = () => {
    setStagedPhoto(null);
    setErrorMsg('');
  };

  const handleSave = async () => {
    if (!canEditOwnAvatar) {
      setErrorMsg('บัญชีนี้ไม่สามารถแก้ไขรูปโปรไฟล์ได้');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      const res = await updateAvatar(
        selectedEmoji,
        hasPhotoChanged ? { photo: stagedPhoto } : undefined
      );
      if (res.success) {
        setSuccessToast(true);
        setTimeout(() => {
          setSuccessToast(false);
          onSuccess?.();
          onClose();
        }, 600);
      } else {
        setErrorMsg(res.message || 'ไม่สามารถบันทึกรูปประจำตัวได้');
      }
    } catch (e) {
      setErrorMsg('เกิดข้อผิดพลาดในการบันทึกรูป');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div 
      id="avatar-selector-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto transition-opacity"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh] transform transition-transform"
      >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-850/80">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-300 dark:border-amber-700 shadow-2xs">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  เปลี่ยนรูปตัวการ์ตูนประจำตัว
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  เลือกรูปสัตว์น่ารักที่คุณชอบเพื่อแสดงแทนตัวคุณในระบบ
                </p>
              </div>
            </div>

            <button
              id="close-avatar-modal-btn"
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Current Selection & Preview Banner */}
          <div className="px-4 sm:px-5 py-3 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent dark:from-amber-500/15 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center space-x-3.5 min-w-0">
              <div className="relative shrink-0">
                <AnimalAvatar
                  avatarPhoto={stagedPhoto}
                  avatarEmoji={selectedEmoji}
                  identifier={user?.username || user?.uid}
                  name={user?.name}
                  isAdmin={user?.role === 'admin'}
                  size="xl"
                  className="shadow-md ring-2 ring-amber-400/40"
                />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1 flex-wrap">
                  <span>ตัวอย่างรูปที่คุณเลือก:</span>
                  {stagedPhoto ? (
                    <span className="px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px]">
                      รูปถ่ายจริง
                    </span>
                  ) : isDefault && (
                    <span className="px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px]">
                      ค่าเริ่มต้น
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {stagedPhoto ? `รูปถ่ายของฉัน (สำรอง: ${previewProfile.emoji})` : `${previewProfile.emoji} ${previewProfile.name}`}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  พนักงาน: <span className="font-semibold text-slate-700 dark:text-slate-300">{user?.name}</span> (@{user?.username})
                </div>
              </div>
            </div>

            <button
              id="reset-avatar-default-btn"
              type="button"
              onClick={handleResetToDefault}
              className={clsx(
                "px-2.5 py-1.5 text-xs font-semibold rounded-xl border transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-2xs",
                isDefault
                  ? "border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed bg-slate-50 dark:bg-slate-800/40"
                  : "border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 bg-white dark:bg-slate-900"
              )}
              disabled={isDefault}
              title="คืนค่าเป็นรูปตัวการ์ตูนเริ่มต้นตามระบบ"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ใช้รูปเริ่มต้น</span>
            </button>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto">
            {/* Section 1: รูปถ่ายของฉัน */}
            <div className="p-4 sm:px-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-14 h-14 rounded-2xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden flex items-center justify-center shrink-0 shadow-2xs">
                    {stagedPhoto ? (
                      <img
                        src={stagedPhoto}
                        alt="ตัวอย่างรูปถ่ายของฉัน"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-2xl leading-none select-none">{previewProfile.emoji}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                      <Camera className="w-4 h-4 text-sky-500 shrink-0" />
                      <span>รูปถ่ายของฉัน</span>
                      {hasPhotoChanged && (
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                          รอการบันทึก
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      อัปโหลดรูปจริงของคุณได้เฉพาะบัญชีตัวเอง (ระบบจะครอป 160×160 px และย่อไม่เกิน 40KB อัตโนมัติ)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <input
                    ref={fileInputRef}
                    id="avatar-photo-input"
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoFileChange}
                    className="hidden"
                  />
                  <button
                    id="upload-avatar-photo-btn"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={processingPhoto || saving || !canEditOwnAvatar}
                    className="px-3 py-2 text-xs font-semibold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingPhoto ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>กำลังย่อรูป...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-3.5 h-3.5" />
                        <span>อัปโหลดรูป</span>
                      </>
                    )}
                  </button>

                  <button
                    id="remove-avatar-photo-btn"
                    type="button"
                    onClick={handleRemovePhoto}
                    disabled={!stagedPhoto || processingPhoto || saving || !canEditOwnAvatar}
                    className={clsx(
                      "px-3 py-2 text-xs font-semibold rounded-xl border transition flex items-center gap-1.5 cursor-pointer",
                      !stagedPhoto || processingPhoto || saving || !canEditOwnAvatar
                        ? "border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-600 bg-slate-100/60 dark:bg-slate-800/40 cursor-not-allowed"
                        : "border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    )}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ลบรูป กลับไปใช้ตัวการ์ตูน</span>
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="mt-2.5 px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

          {/* Search & Categories Bar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="search-animal-input"
                type="text"
                placeholder="ค้นหาตัวการ์ตูน (เช่น แมว, ควาย, เสือ, นก, วาฬ...)"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500 transition"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Category Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  id={`cat-filter-${cat.id}`}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={clsx(
                    "px-2.5 py-1.5 rounded-xl font-semibold transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 shadow-2xs",
                    selectedCategory === cat.id
                      ? "bg-amber-500 text-white shadow-amber-500/20"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  )}
                >
                  <span>{cat.icon}</span>
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Grid of Avatar Options */}
          <div className="p-4 sm:p-5 bg-slate-50/50 dark:bg-slate-900/50">
            {filteredAnimals.length === 0 ? (
              <div className="py-12 text-center text-slate-400 dark:text-slate-500">
                <Smile className="w-10 h-10 mx-auto mb-2 opacity-50" />
                <p className="text-sm font-medium">ไม่พบตัวการ์ตูนที่ตรงกับ "{searchTerm}"</p>
                <p className="text-xs mt-1">ลองพิมพ์ค้นหาด้วยคำอื่น หรือเลือกจากหมวดหมู่</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5 sm:gap-3">
                {filteredAnimals.map((item) => {
                  const isSelected = selectedEmoji === item.emoji;
                  return (
                    <button
                      key={item.emoji + item.name}
                      id={`animal-option-${item.emoji}`}
                      type="button"
                      onClick={() => handleSelectAnimal(item.emoji)}
                      className={clsx(
                        "group relative p-2.5 sm:p-3 rounded-2xl border text-center transition-all flex flex-col items-center justify-center cursor-pointer shadow-2xs hover:scale-[1.02] active:scale-98",
                        isSelected
                          ? "ring-2 ring-amber-500 border-amber-500 bg-amber-50/90 dark:bg-amber-950/60 shadow-md"
                          : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800"
                      )}
                    >
                      {isSelected && (
                        <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-amber-500 text-white flex items-center justify-center text-[10px] shadow-xs">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}

                      <div
                        className={clsx(
                          "w-11 h-11 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center text-2xl sm:text-3xl border mb-1.5 transition-transform group-hover:scale-105 shadow-2xs",
                          item.bg,
                          item.darkBg,
                          item.border,
                          item.darkBorder
                        )}
                      >
                        <span className="leading-none drop-shadow-2xs">{item.emoji}</span>
                      </div>

                      <span
                        className={clsx(
                          "text-[11px] sm:text-xs font-semibold truncate max-w-full block leading-tight",
                          isSelected
                            ? "text-amber-700 dark:text-amber-300 font-bold"
                            : "text-slate-700 dark:text-slate-300"
                        )}
                        title={item.name}
                      >
                        {item.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Custom Emoji Input Section */}
            <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Smile className="w-3.5 h-3.5 text-amber-500" />
                    <span>หรือพิมพ์อีโมจิอื่นที่ต้องการเอง:</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    พิมพ์หรือวางอีโมจิจากแป้นพิมพ์โทรศัพท์หรือคีย์บอร์ดคอมพิวเตอร์
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id="custom-emoji-input"
                    type="text"
                    maxLength={4}
                    placeholder="เช่น 🦄, 🐼, 🌟"
                    value={customInput}
                    onChange={handleCustomInputChange}
                    className="w-24 text-center py-1.5 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                  {customInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedEmoji(customInput);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 cursor-pointer"
                    >
                      นำไปใช้
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
          </div>

          {/* Footer Action Bar */}
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-850/80 flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {errorMsg && (
                <span className="text-red-500 dark:text-red-400 font-medium">
                  {errorMsg}
                </span>
              )}
              {successToast && (
                <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  บันทึกรูปประจำตัวเรียบร้อยแล้ว!
                </span>
              )}
            </div>

            <div className="flex items-center space-x-2 shrink-0">
              <button
                id="cancel-avatar-btn"
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-xl transition cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                id="save-avatar-btn"
                type="button"
                onClick={handleSave}
                disabled={saving || processingPhoto || !hasChanged || !canEditOwnAvatar}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-amber-500 hover:bg-amber-600 active:scale-98 rounded-xl transition shadow-md shadow-amber-500/25 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>กำลังบันทึก...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>บันทึกรูปประจำตัว</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
  );
}
