//! A physical camera (position, aim, focal length, f-stop, focus distance,
//! sensor width) and the small matrix maths the forge needs. Matrices are
//! column-major `[[f32; 4]; 4]` (`m[column][row]`), as WGSL reads them;
//! clip depth is wgpu's 0..1.

pub(crate) type Mat4 = [[f32; 4]; 4];
pub(crate) type Vec3 = [f32; 3];

pub(crate) const IDENTITY: Mat4 = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]];

pub(crate) fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub(crate) fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub(crate) fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub(crate) fn normalize(a: Vec3) -> Vec3 {
    let length = dot(a, a).sqrt().max(1e-12);
    [a[0] / length, a[1] / length, a[2] / length]
}

pub(crate) fn mul(a: &Mat4, b: &Mat4) -> Mat4 {
    let mut out = [[0.0; 4]; 4];
    for (column, out_column) in out.iter_mut().enumerate() {
        for (row, value) in out_column.iter_mut().enumerate() {
            *value = (0..4).map(|k| a[k][row] * b[column][k]).sum();
        }
    }
    out
}

pub(crate) fn transform_point(m: &Mat4, p: Vec3) -> [f32; 4] {
    let mut out = [0.0; 4];
    for (row, value) in out.iter_mut().enumerate() {
        *value = m[0][row] * p[0] + m[1][row] * p[1] + m[2][row] * p[2] + m[3][row];
    }
    out
}

pub(crate) fn translation(t: Vec3) -> Mat4 {
    let mut m = IDENTITY;
    m[3] = [t[0], t[1], t[2], 1.0];
    m
}

pub(crate) fn scale(s: Vec3) -> Mat4 {
    let mut m = IDENTITY;
    m[0][0] = s[0];
    m[1][1] = s[1];
    m[2][2] = s[2];
    m
}

pub(crate) fn rotation_y(angle: f32) -> Mat4 {
    let (s, c) = angle.sin_cos();
    [[c, 0.0, -s, 0.0], [0.0, 1.0, 0.0, 0.0], [s, 0.0, c, 0.0], [0.0, 0.0, 0.0, 1.0]]
}

pub(crate) fn rotation_x(angle: f32) -> Mat4 {
    let (s, c) = angle.sin_cos();
    [[1.0, 0.0, 0.0, 0.0], [0.0, c, s, 0.0], [0.0, -s, c, 0.0], [0.0, 0.0, 0.0, 1.0]]
}

pub(crate) fn rotation_z(angle: f32) -> Mat4 {
    let (s, c) = angle.sin_cos();
    [[c, s, 0.0, 0.0], [-s, c, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]
}

/// Right-handed view matrix looking from `eye` at `target`.
pub(crate) fn look_at(eye: Vec3, target: Vec3, up: Vec3) -> Mat4 {
    let f = normalize(sub(target, eye));
    let s = normalize(cross(f, up));
    let u = cross(s, f);
    [
        [s[0], u[0], -f[0], 0.0],
        [s[1], u[1], -f[1], 0.0],
        [s[2], u[2], -f[2], 0.0],
        [-dot(s, eye), -dot(u, eye), dot(f, eye), 1.0],
    ]
}

/// Right-handed perspective, depth 0 (near) .. 1 (far).
pub(crate) fn perspective(fov_y: f32, aspect: f32, near: f32, far: f32) -> Mat4 {
    let f = 1.0 / (fov_y * 0.5).tan();
    let range = far / (near - far);
    [
        [f / aspect, 0.0, 0.0, 0.0],
        [0.0, f, 0.0, 0.0],
        [0.0, 0.0, range, -1.0],
        [0.0, 0.0, range * near, 0.0],
    ]
}

/// General 4x4 inverse (cofactors). Singular input gives the identity.
pub(crate) fn inverse(m: &Mat4) -> Mat4 {
    let a: [f32; 16] = std::array::from_fn(|i| m[i / 4][i % 4]);
    let mut inv = [0.0f32; 16];
    inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
    if det.abs() < 1e-20 {
        return IDENTITY;
    }
    std::array::from_fn(|column| std::array::from_fn(|row| inv[column * 4 + row] / det))
}

/// A physical camera. Depth of field follows the thin-lens model from
/// `focal_length_mm`, `f_stop` and `focus_distance` on a sensor
/// `sensor_width_mm` wide (36 = full frame).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Camera {
    pub(crate) position: Vec3,
    pub(crate) target: Vec3,
    pub(crate) focal_length_mm: f32,
    /// Clockwise image rotation in radians around the optical axis.
    pub(crate) roll: f32,
    pub(crate) sensor_width_mm: f32,
    pub(crate) f_stop: f32,
    /// Metres from the lens to the plane in focus.
    pub(crate) focus_distance: f32,
    pub(crate) near: f32,
    pub(crate) far: f32,
    /// An exact vertical field of view (radians) that replaces the one the
    /// focal length and sensor give; 0 = none. Auto Map cameras need it.
    pub(crate) fov_y_exact: f32,
    /// Lens shift in NDC (x right, y up): the picture moves by this much,
    /// as the 2D layers' `cameraPanX/Y` do (`-panX * 0.04`, `panY * 0.04`).
    pub(crate) shift: [f32; 2],
}

impl Default for Camera {
    fn default() -> Self {
        Self {
            position: [0.0, 1.6, 6.0],
            target: [0.0, 1.0, 0.0],
            focal_length_mm: 50.0,
            roll: 0.0,
            sensor_width_mm: 36.0,
            f_stop: 2.0,
            focus_distance: 6.0,
            near: 0.05,
            far: 200.0,
            fov_y_exact: 0.0,
            shift: [0.0; 2],
        }
    }
}

impl Camera {
    /// Vertical field of view for an image `aspect` wide (width / height).
    pub(crate) fn fov_y(&self, aspect: f32) -> f32 {
        if self.fov_y_exact > 0.0 {
            return self.fov_y_exact;
        }
        let sensor_height = self.sensor_width_mm / aspect.max(1e-3);
        2.0 * (sensor_height * 0.5 / self.focal_length_mm.max(1.0)).atan()
    }

    pub(crate) fn view(&self) -> Mat4 {
        let view = look_at(self.position, self.target, [0.0, 1.0, 0.0]);
        // Rotate before projection so portrait targets retain square pixels.
        if self.roll == 0.0 { view } else { mul(&rotation_z(-self.roll), &view) }
    }

    pub(crate) fn projection(&self, aspect: f32) -> Mat4 {
        let mut p = perspective(self.fov_y(aspect), aspect, self.near, self.far);
        // clip.x += -shift.x * z_view and w = -z_view: ndc.x moves by shift.x.
        p[2][0] = -self.shift[0];
        p[2][1] = -self.shift[1];
        p
    }

    pub(crate) fn view_projection(&self, aspect: f32) -> Mat4 {
        mul(&self.projection(aspect), &self.view())
    }

    /// Circle of confusion diameter in pixels for a point `depth` metres in
    /// front of the lens, on an image `width` pixels wide. Signed: negative
    /// in front of the focus plane.
    pub(crate) fn coc_pixels(&self, depth: f32, width: f32) -> f32 {
        let f = self.focal_length_mm / 1000.0;
        let aperture = f / self.f_stop.max(0.5);
        let s = self.focus_distance.max(f * 1.01);
        let coc = aperture * f * (depth - s) / (depth.max(1e-4) * (s - f));
        coc / (self.sensor_width_mm / 1000.0) * width
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portrait_roll_places_left_above_right_without_changing_depth() {
        let mut camera = Camera { position: [0., 0., 3.], target: [0.; 3], ..Camera::default() };
        let left = [-0.5, 0., 0.];
        let original = transform_point(&camera.view_projection(1.), left);
        for aspect in [9. / 16., 16. / 9.] {
            for direction in [-1., 1.] {
                camera.roll = direction * std::f32::consts::FRAC_PI_2;
                let vp = camera.view_projection(aspect);
                let top = transform_point(&vp, left);
                let bottom = transform_point(&vp, [0.5, 0., 0.]);
                assert!(top[0].abs() < 1e-5 && top[1] * direction > 0.);
                assert!((top[1] + bottom[1]).abs() < 1e-5);
                assert!((top[1] / aspect + original[0] * direction).abs() < 1e-5);
                assert_eq!(top[2..], original[2..]);
            }
        }
    }

    #[test]
    fn inverse_undoes_a_view_projection() {
        let camera = Camera::default();
        let m = camera.view_projection(16.0 / 9.0);
        let product = mul(&m, &inverse(&m));
        for (column, values) in product.iter().enumerate() {
            for (row, value) in values.iter().enumerate() {
                let expected = if column == row { 1.0 } else { 0.0 };
                assert!((value - expected).abs() < 1e-4);
            }
        }
    }

    #[test]
    fn the_focus_plane_is_sharp_and_depth_maps_near_to_zero() {
        let camera = Camera::default();
        assert!(camera.coc_pixels(camera.focus_distance, 1920.0).abs() < 1e-3);
        assert!(camera.coc_pixels(2.0, 1920.0) < 0.0 && camera.coc_pixels(20.0, 1920.0) > 0.0);
        // 50mm f/2 focused at 6 m: a far background is ~ a few % of the width.
        let far = camera.coc_pixels(1000.0, 1920.0);
        assert!(far > 10.0 && far < 40.0, "{far}");
        let vp = camera.view_projection(1.0);
        let forward = normalize(sub(camera.target, camera.position));
        let near_point = std::array::from_fn(|i| camera.position[i] + forward[i] * camera.near);
        let at_near = transform_point(&vp, near_point);
        assert!((at_near[2] / at_near[3]).abs() < 1e-3);
    }
}
