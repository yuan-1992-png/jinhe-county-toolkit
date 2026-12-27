try {
  await import('https://cdn.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0.196.0/artifact/bundle.js');
} catch {
  try {
    await import('https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0.196.0/artifact/bundle.js');
  } catch (error) {
    const message = '金河变量引擎未能加载。请检查 CDN 连通性，再刷新当前聊天。';
    window.parent?.toastr?.warning?.(message);
    console.warn(message, error?.name);
  }
}
