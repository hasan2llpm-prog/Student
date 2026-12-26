-- User-controlled OCR availability; the local image and PDF contents never leave the device.
insert into public.student_preview_flags_v1(feature_key,name,description,state)
values('reader_ocr','قراءة نص الصور','استخراج النص من الصور والصفحات المصورة على الجهاز واختيار اللغة والأقسام دون رفع المستند.','active')
on conflict(feature_key) do nothing;
