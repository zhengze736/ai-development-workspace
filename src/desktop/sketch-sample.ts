// Executed explicitly in SketchUp's Ruby console in an empty disposable model.
export function sampleScript(id: string, hash: string) {
  if (!/^[\da-f-]{36}$/i.test(id) || !/^[\da-f]{64}$/i.test(hash))
    throw Error('Invalid verification identity')
  return `# encoding: UTF-8
require 'sketchup.rb'
require 'json'
require 'digest'
module ADWBoxCheck
  def self.run_adw_check
    m = Sketchup.active_model
    raise 'Open a new, empty, unsaved test model first.' unless m.path.empty? && m.entities.empty? && m.active_path.nil?
    root = File.dirname(__FILE__)
    file = File.join(root, 'sample.skp')
    png = File.join(root, 'preview.png')
    receipt = File.join(root, 'receipt.json')
    raise 'Existing output, start a new check.' if [file,png,receipt].any? { |x| File.exist?(x) }
    view = m.active_view
    camera = view.camera
    m.start_operation('Local box verification', true)
    begin
      grp = m.entities.add_group
      face = grp.entities.add_face([0,0,0], [100.mm,0,0], [100.mm,60.mm,0], [0,60.mm,0])
      face.reverse! if face.normal.z < 0
      face.pushpull(20.mm)
      view.zoom_extents
      raise 'No preview.' unless view.write_image(png, 900, 600, true)
      raise 'Cannot save test copy.' unless m.save_copy(file)
    ensure
      m.abort_operation
      view.camera = camera
    end
    m.start_operation('Read the saved model', true)
    begin
      loaded = m.definitions.load(file)
      raise 'Cannot reopen.' unless loaded
      box = loaded.bounds
      dims = [box.width,box.height,box.depth].map { |n| n.to_mm.round(3) }
      data = { id: '${id}', kind: 'sketch', requestHash: '${hash}', status: 'completed', file: 'sample.skp', sha256: Digest::SHA256.file(file).hexdigest, units: 'mm', dimensions: dims, reopened: true }
      File.write(receipt,JSON.pretty_generate(data))
    ensure
      m.abort_operation
    end
    UI.messagebox('Saved sample.skp, preview.png and receipt.json. Return to Workspace for verification.')
  end
  self.run_adw_check
end
`
}
