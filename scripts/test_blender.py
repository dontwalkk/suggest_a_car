import bpy
import math
import sys

# Clear default scene
bpy.ops.wm.read_factory_settings(use_empty=True)

# Create a test car body
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.6))
body = bpy.context.active_object
body.name = "Body"
body.scale = (1.9, 4.4, 0.7)
bpy.ops.object.transform_apply(scale=True)

# Export GLB test
output_path = "driving-game/public/models/cars/test.glb"
bpy.ops.export_scene.gltf(filepath=output_path, export_format='GLB')
print("EXPORT_SUCCESS")
