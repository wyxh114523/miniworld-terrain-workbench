/* ============================================================================
 * 沙盒地形工作台 · 体素拾取（体素 DDA）
 * 直接读世界数据，不依赖网格：给定射线原点与方向，返回第一个实体方块及命中面。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var W = SBW.CONFIG.WORLD;
  var YMIN = W.Y_MIN, YMAX = W.Y_MAX;

  var Picker = {
    /**
     * @param {number} ox,oy,oz 射线原点
     * @param {number} dx,dy,dz 单位方向
     * @param {number} maxDist   最大距离
     * @param {number} [sliceY]  剖切高度：高于它的方块视为不存在
     * @returns {{x,y,z,nx,ny,nz,id,t}|null}
     */
    cast: function (ox, oy, oz, dx, dy, dz, maxDist, sliceY) {
      var world = SBW.World, B = SBW.Blocks;
      var solid = B.solid, known = B.known;
      var topY = (sliceY == null) ? YMAX : Math.min(YMAX, sliceY);

      var x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
      var sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
      var tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
      var tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
      var tdz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
      var tmx = dx !== 0 ? (dx > 0 ? (x + 1 - ox) : (ox - x)) * tdx : Infinity;
      var tmy = dy !== 0 ? (dy > 0 ? (y + 1 - oy) : (oy - y)) * tdy : Infinity;
      var tmz = dz !== 0 ? (dz > 0 ? (z + 1 - oz) : (oz - z)) * tdz : Infinity;

      var t = 0, nx = 0, ny = 0, nz = 0;
      for (var step = 0; step < 8192; step++) {
        // step 0 是相机所在格：相机陷在方块里时不误判为命中
        if (step > 0 && y >= YMIN && y <= topY) {
          var id = world.getBlock(x, y, z);
          if (solid[id] || !known[id]) {
            return { x: x, y: y, z: z, nx: nx, ny: ny, nz: nz, id: id, t: t };
          }
        }
        if (tmx < tmy && tmx < tmz) {
          t = tmx; tmx += tdx; x += sx; nx = -sx; ny = 0; nz = 0;
        } else if (tmy < tmz) {
          t = tmy; tmy += tdy; y += sy; nx = 0; ny = -sy; nz = 0;
        } else {
          t = tmz; tmz += tdz; z += sz; nx = 0; ny = 0; nz = -sz;
        }
        if (t > maxDist) return null;
      }
      return null;
    }
  };

  SBW.Picker = Picker;
})(window.SBW = window.SBW || {});
